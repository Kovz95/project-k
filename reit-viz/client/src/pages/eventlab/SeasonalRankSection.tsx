// Seasonal Rank view (Event Lab › Performance › Seasonal Rank) —
// docs/seasonal-rank-plan.md S2/S3.
//
// Ranks the page's scope by a point-in-time seasonal forecast: the same MM-DD
// span (as-of date → +H) over PRIOR years only, scored as a shrunk t-stat of
// the return minus its peers' (shared/seasonalRank). Validate walks that score
// forward (lib/rankValidate) next to two placebos — a calendar-shuffled score
// and the whole pipeline on random walks — and, optionally, the scan's mined
// windows in and out of sample.
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { usePersistedSort } from "@/lib/useTableSort";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TableWindow, SpacerRow } from "@/components/TableWindow";
import { Loader2, Download, ChevronDown, ChevronRight, LayoutGrid as WallIcon, ListOrdered, Play, Square } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Hinted } from "@/components/Hinted";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { LiveTally, tallyLive, trackOfCourse } from "@/components/LiveTally";
import { CourseBadge, CourseRest, courseShare, COURSE_HEADER, REST_HEADER, COURSE_FILTER_LABEL, REST_FILTER_LABEL, courseHint, restHint } from "@/components/CourseBadge";
import { DirectionBadge, DirectionPairBadge, DIRECTION_HEADER, DIRECTION_FILTER_LABEL, directionHint, directionSort, directionValue, directionCsv, directionPairSort, directionPairValue, directionPairCsv } from "@/components/DirectionBadge";
import { useAbsDirection, type DirCell } from "@/lib/useAbsDirection";
import { splitPairSymbol } from "@/lib/pairSymbol";
import { swHeader as swHeaderBase, swHint as swHintBase, swFilterLabel as swFilterLabelBase, type SwConcept, type SwCtx } from "@/lib/seasonalWindowColumns";
import { PRICE_VIEW, fmtChange, swCtxOf, type MetricView } from "@/lib/metricView";
import type { Hint } from "@/lib/hints/types";
import { CourseStudyPanel } from "./CourseStudyPanel";
import { RankCorrTable } from "@/components/ValidateTable";
import { PeriodChartsButton } from "@/components/PeriodChartsButton";
import type { SeasonalScanOpts } from "@shared/seasonalScan";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { createWallFromTickers } from "@/lib/walls";
import { stashWeeklyRanksImport } from "@/lib/pairRankHandoff";
import { seasonalBars } from "@/lib/seasonalRankSeries";
import { usePublishRankSettings } from "@/lib/rankSettings";
import { SeasonalPathPanel } from "./SeasonalPathPanel";
import "@/lib/hints/seasonalRank"; // registers the srk-* hint catalog
import { Sparkline } from "@/components/perf/Sparkline";
import { SparkCell } from "@/components/perf/SparkCell";
import { PathDialog } from "@/components/perf/PathDialog";
import { usePathSize } from "@/components/perf/pathSize";
import { useSeasonalSparksLive, type BarsByName } from "@/lib/perfPathsData";
import { checkWindowRelevance, seasonalStrength, liveTrack, rowHoverClass, LIVE_TITLE, type SeasonalPatternRow, type SeasonalWindow, type SeasonalRankBy, type SeasonalSide } from "@/lib/seasonalWindows";
import { seasonalWindowPaths, type SeasonalPaths } from "@shared/seasonalScan";
import { resampleBars, barsFor } from "@shared/barMode";
import { SR_HORIZONS, SR_DEFAULTS, barsReturnFor, doyIndex, mmddOfDoy, liveAndUpcomingNet, srHorizon, type SRBar, type SRHorizonKey } from "@shared/seasonalRank";
import {
  rankSeasonal, validateSeasonal, packBars, SR_VALIDATE_DEFAULTS,
  type SRInput, type SRRankResult, type SRRow, type SRValidateCfg, type SRValidateResult,
} from "@/lib/seasonalRankRun";
import type { RankValidateResult } from "@/lib/rankValidate";

export type PeerLevel = "scope" | "sector" | "subsector" | "industryGroup" | "industry" | "subindustry";
export type RankMode = "windows" | "forecast";
export type WindowTiming = "any" | "live" | "soon";
export type RankSubject = "stocks" | "pairs";
export interface SeasonalRankCfg {
  /** What gets ranked: the scope's stocks, or the page's pair set (A/B ratios). */
  subject: RankSubject;
  /** windows = rank stocks by their Seasonal Patterns windows (the page's criteria);
   *  forecast = the point-in-time seasonal score with Validate. */
  mode: RankMode;
  timing: WindowTiming;
  /** "soon" = live, or starting within this many days. */
  soonDays: number;
  /** "page" = the Seasonal Patterns rank-by setting. */
  wRankBy: "page" | SeasonalRankBy;
  horizon: SRHorizonKey;
  peers: boolean;
  peerLevel: PeerLevel;
  /** Subtract each year's average span return: seasonality without drift. */
  calendarOnly: boolean;
  lookback: number;
  minYears: number;
  shrinkK: number;
  /** "" = latest data date. */
  asOf: string;
  showN: number;
  valYears: number;
  valWithin: boolean;
  valMined: boolean;
}
export const SEASONAL_RANK_DEFAULTS: SeasonalRankCfg = {
  subject: "stocks", mode: "windows", timing: "any", soonDays: 14, wRankBy: "page",
  horizon: "1M", peers: true, peerLevel: "subindustry", calendarOnly: true, lookback: 0, minYears: SR_DEFAULTS.minYears, shrinkK: SR_DEFAULTS.shrinkK,
  asOf: "", showN: 0, valYears: 8, valWithin: false, valMined: false,
};
const PEER_LEVELS: Array<{ v: PeerLevel; label: string }> = [
  { v: "subindustry", label: "Subindustry" }, { v: "industry", label: "Industry" }, { v: "industryGroup", label: "Industry group" },
  { v: "subsector", label: "Subsector" }, { v: "sector", label: "Sector" }, { v: "scope", label: "Whole scope" },
];

const fmt = (v: number | null | undefined, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(d));
const pct = (v: number | null | undefined, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
const tone = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "text-muted-foreground" : v > 0 ? "text-emerald-400" : v < 0 ? "text-rose-400" : "");
// Metric runs (docs/metric-expansion-plan.md §3.3): each component re-declares these with the
// page's metric (unit in headers, change text, colour orientation). Price = the old text exactly.
const swHeader = (c: SwConcept, ctx: SwCtx = {}) => swHeaderBase(c, ctx);
const swHint = (c: SwConcept, ctx: SwCtx = {}) => swHintBase(c, ctx);
/** Change text in the view's unit; price keeps the "+0.00%" (≥ 0 signed) form. */
const pctOf = (mv: MetricView) => (v: number | null | undefined, d = 2) => (mv.isPrice ? pct(v, d) : fmtChange(v, mv.unit, d));
/** Tone with the view's colour orientation (a rising multiple is red). */
const toneOf = (mv: MetricView) => (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "text-muted-foreground" : v === 0 ? "" : (v > 0) === mv.upGreen ? "text-emerald-400" : "text-rose-400");
/** Shadowing helpers bound to a view's SwCtx. */
const swOf = (mv: MetricView) => {
  const sw = swCtxOf(mv);
  return {
    sw,
    swHeader: (c: SwConcept, ctx: SwCtx = {}) => swHeaderBase(c, { ...sw, ...ctx }),
    swHint: (c: SwConcept, ctx: SwCtx = {}) => swHintBase(c, { ...sw, ...ctx }),
    swFilterLabel: (c: SwConcept, ctx: SwCtx = {}) => swFilterLabelBase(c, { ...sw, ...ctx }),
  };
};

/** Run on the worker; fall back inline if the worker can't start. */
function runWorker<T>(type: "rank" | "validate", payload: unknown, onStage: (s: string) => void, inline: () => T, signal: { cancelled: boolean; terminate?: () => void }): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let w: Worker;
    try { w = new Worker(new URL("../../workers/seasonalRank.worker.ts", import.meta.url), { type: "module" }); }
    catch { try { resolve(inline()); } catch (e) { reject(e); } return; }
    signal.terminate = () => { w.terminate(); reject(new Error("cancelled")); };
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === "stage") onStage(m.stage);
      else if (m.type === "result") { w.terminate(); resolve(m.result as T); }
      else if (m.type === "error") { w.terminate(); reject(new Error(m.error)); }
    };
    w.onerror = () => { w.terminate(); try { resolve(inline()); } catch (e) { reject(e); } };
    w.postMessage({ type, payload });
  });
}

// Chart says (docs/absolute-direction-plan.md): a stock row reads its own chart; a pair row (A/B, pairs
// mode) shows each leg's reading ("A ▲▲ / B ▼") and sorts by long-leg score − short-leg score; a basket "—".
type DirGet = (sym: string | null | undefined) => DirCell | null;
const dirLegs = (get: DirGet, t: string, pair: boolean): [string, DirCell | null, string, DirCell | null] | null => {
  const pr = pair ? splitPairSymbol(t) : null;
  return pr ? [pr[0], get(pr[0]), pr[1], get(pr[1])] : null;
};
const dirSortOf = (get: DirGet, t: string, pair: boolean): number | null => {
  const l = dirLegs(get, t, pair);
  return l ? directionPairSort(l[1], l[3]) : directionSort(get(t));
};
const dirFilterOf = (get: DirGet, t: string, pair: boolean): string | null => {
  const l = dirLegs(get, t, pair);
  return l ? directionPairValue(l[1], l[3]) : directionValue(get(t));
};
const dirCsvOf = (get: DirGet, t: string, pair: boolean): string => {
  const l = dirLegs(get, t, pair);
  return l ? directionPairCsv(l[1], l[3]) : directionCsv(get(t));
};
const dirSymsOf = (tickers: readonly string[], pair: boolean): string[] => tickers.flatMap((t) => (pair ? splitPairSymbol(t) ?? [t] : [t]));
const pairDirectionHint = (): Hint => { const h = directionHint(); return { ...h, read: `${h.read ?? ""} Pair rows: each leg's own chart, A (long) / B (short), sorted by A's score minus B's, halved to the same −5..+5 scale as single names; hover a leg for its checks.` }; };
function ChartSaysCell({ get, t, pair, testId }: { get: DirGet; t: string; pair: boolean; testId: string }) {
  const l = dirLegs(get, t, pair);
  if (!l) return <DirectionBadge cell={get(t)} testId={testId} />;
  return <DirectionPairBadge a={l[0]} b={l[2]} ca={l[1]} cb={l[3]} testId={testId} />;
}

type SortKey = "rank" | "ticker" | "name" | "group" | "score" | "exp" | "raw" | "median" | "win" | "t" | "n" | "live" | "next" | "course" | "rest" | "chart";

interface SectionProps {
  rows: any[];
  scanRows?: SeasonalPatternRow[];
  /** The scope's rows with each side cut to the windows Seasonal Patterns shows. */
  windowRows?: SeasonalPatternRow[];
  pageRankBy: SeasonalRankBy;
  scanBusy?: boolean;
  loadPaths?: (row: SeasonalPatternRow, w: SeasonalWindow) => Promise<SeasonalPaths>;
  /** The page's pair set: pair rows cut to their visible windows, their ratio bars, size, busy. */
  pairRows?: SeasonalPatternRow[];
  pairBars?: Record<string, Array<{ date: string; close: number }>>;
  pairCount?: number;
  pairsBusy?: boolean;
  /** Path sparklines (docs/perf-path-charts-plan.md) + composite bars for them. */
  showPaths?: boolean;
  barsByName?: BarsByName;
  cfg: SeasonalRankCfg;
  setCfg: (p: Partial<SeasonalRankCfg>) => void;
  /** The page's seasonal scan settings (for the out-of-sample course study). */
  scanOpts?: SeasonalScanOpts;
  /** The page's metric + change mode (docs/metric-expansion-plan.md §3.3). Default price. */
  mv?: MetricView;
}

/** Event Lab › Performance › Seasonal Rank: two ways to rank. */
export function SeasonalRankSection(props: SectionProps) {
  const { cfg, setCfg } = props;
  const pairsMode = cfg.subject === "pairs";
  usePublishRankSettings("seasonal", pairsMode ? null : { horizon: cfg.horizon, peers: cfg.peers, peerLevel: cfg.peerLevel, calendarOnly: cfg.calendarOnly, lookback: cfg.lookback, minYears: cfg.minYears, shrinkK: cfg.shrinkK }, "Seasonal Rank");
  return (
    <div data-testid="seasonal-rank-view" className="text-xs">
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border bg-card">
        <span className="font-semibold">Seasonal Rank</span>
        <Hinted id="srk-subject"><div className="flex items-center bg-muted rounded p-0.5" data-testid="srk-subject">
          {([["stocks", "Stocks"], ["pairs", `Pairs${props.pairCount ? ` (${props.pairCount.toLocaleString()})` : ""}`]] as const).map(([k, l]) => (
            <button key={k} onClick={() => setCfg({ subject: k })} className={`px-2 py-0.5 rounded text-[11px] ${(cfg.subject ?? "stocks") === k ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`} data-testid={`srk-subject-${k}`}>{l}</button>
          ))}
        </div></Hinted>
        <Hinted id="srk-mode"><div className="flex items-center bg-muted rounded p-0.5" data-testid="srk-mode">
          {([["windows", "From Seasonal Patterns windows"], ["forecast", "Point-in-time forecast + Validate"]] as const).map(([k, l]) => (
            <button key={k} onClick={() => setCfg({ mode: k })} className={`px-2 py-0.5 rounded text-[11px] ${cfg.mode === k ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`} data-testid={`srk-mode-${k}`}>{l}</button>
          ))}
        </div></Hinted>
      </div>
      {pairsMode && props.mv && !props.mv.isPrice ? (
        <div className="px-3 py-4 text-[11px] text-muted-foreground" data-testid="srk-pairs-metric">
          Pairs are price only for now: switch the <b className="text-foreground">Run on</b> picker back to Price to rank the pair set's A/B ratios, or rank <b className="text-foreground">Stocks</b> on {props.mv.metric}.
        </div>
      ) : pairsMode && !props.pairCount ? (
        <div className="px-3 py-4 text-[11px] text-muted-foreground" data-testid="srk-pairs-empty">
          No pair set yet. Use the <b className="text-foreground">Pairs</b> button in the toolbar to pick legs (or a basket / group); every A/B pair of them is scanned for seasonal windows and ranked here.
        </div>
      ) : pairsMode && props.pairsBusy && !(props.pairRows?.length) ? (
        <div className="px-3 py-4 text-[11px] text-muted-foreground flex items-center gap-1" data-testid="srk-pairs-busy"><Loader2 className="w-3 h-3 animate-spin" />Scanning {props.pairCount?.toLocaleString()} pair ratios…</div>
      ) : cfg.mode === "windows"
        ? <WindowsRank {...props} windowRows={pairsMode ? props.pairRows : props.windowRows} pairsMode={pairsMode} />
        : <ForecastRank rows={props.rows} scanRows={pairsMode ? props.pairRows : props.scanRows} cfg={cfg} setCfg={setCfg} pairBars={pairsMode ? props.pairBars : undefined} mv={pairsMode ? PRICE_VIEW : props.mv ?? PRICE_VIEW} scanBusy={pairsMode ? props.pairsBusy : props.scanBusy} />}
    </div>
  );
}

// ─── Windows mode ─────────────────────────────────────────────────────────────
// Every stock's windows exactly as Seasonal Patterns shows them (scan settings,
// window filters, min |t|, rank-by, Show N), optionally only those live now /
// starting soon; each stock ranked by its BEST such window, bullish and
// bearish lists apart.

interface WinPick { row: SeasonalPatternRow; w: SeasonalWindow; strength: number; count: number; status: { live: boolean; startsIn: number; endsIn: number } | null }

const RANK_BY_LABEL: Record<SeasonalRankBy, string> = { t: "t-stat", avg: "Avg %", med: "Median %", win: "% yrs right way" };

type WSortKey = "rank" | "ticker" | "window" | "days" | "when" | "avg" | "med" | "win" | "t" | "n" | "now" | "course" | "rest" | "chart" | "count";
type RankedPick = WinPick & { rank: number };
/** Days until the window starts (0 = live now); null when neither. */
const whenDays = (p: WinPick): number | null => (p.status?.live ? 0 : p.status && p.status.startsIn >= 0 ? p.status.startsIn : null);
const finite = (x: number | null | undefined) => (x != null && Number.isFinite(x) ? x : null);
/** "chart" (Chart says) reads the nightly file, so the component adds it. */
const W_SORT_VAL: Record<Exclude<WSortKey, "rank" | "chart">, (p: WinPick) => number | string | null> = {
  ticker: (p) => String(p.row.ticker),
  window: (p) => p.w.startMMDD ?? null,
  days: (p) => p.w.calendarDays ?? null,
  when: whenDays,
  avg: (p) => finite(p.w.avgReturn),
  med: (p) => finite(p.w.medianReturn),
  win: (p) => finite(p.w.winRate),
  t: (p) => finite(p.w.tStat),
  n: (p) => p.w.years,
  now: (p) => finite(p.w.current?.ret),
  course: (p) => courseShare(p.w.course),
  rest: (p) => finite(p.w.course?.restMean),
  count: (p) => p.count,
};
/** Filter columns, labels in the view's units (the keys never change). */
const wFilterCols = (mv: MetricView): FilterColumn<RankedPick>[] => { const { swFilterLabel } = swOf(mv); return [
  { key: "ticker", type: "text", label: "Ticker", get: (p) => String(p.row.ticker) },
  { key: "window", type: "text", label: "Best window", get: (p) => `${p.w.startLabel} → ${p.w.endLabel}` },
  { key: "days", type: "num", label: swFilterLabel("days"), get: (p) => p.w.calendarDays ?? null },
  { key: "when", type: "num", label: swFilterLabel("starts"), get: whenDays },
  { key: "avg", type: "num", label: swFilterLabel("avg"), get: (p) => finite(p.w.avgReturn) },
  { key: "med", type: "num", label: swFilterLabel("med"), get: (p) => finite(p.w.medianReturn) },
  { key: "win", type: "num", label: swFilterLabel("win"), get: (p) => finite(p.w.winRate) },
  { key: "t", type: "num", label: swFilterLabel("t"), get: (p) => finite(p.w.tStat) },
  { key: "n", type: "num", label: swFilterLabel("n"), get: (p) => p.w.years },
  { key: "now", type: "num", label: swFilterLabel("now"), get: (p) => finite(p.w.current?.ret) },
  { key: "course", type: "num", label: swFilterLabel("course"), get: (p) => courseShare(p.w.course) },
  { key: "rest", type: "num", label: swFilterLabel("rest"), get: (p) => finite(p.w.course?.restMean) },
  { key: "count", type: "num", label: swFilterLabel("count"), get: (p) => p.count },
]; };

// Forecast-table hovers that need surface-specific wording (the rest come from lib/seasonalWindowColumns).
const FORECAST_RANK_HINT: Hint = { does: "Position by seasonal score (highest first).", read: "Click to reverse." };
const FORECAST_COURSE_HINT: Hint = {
  ...courseHint("The strongest live Seasonal Patterns window on the forecast's side (score ≥ 0 → bullish, < 0 → bearish)"),
  note: "Latest date only: blank on an as-of date. The window was picked because it worked in most years, so these counts flatter it.",
};

function WindowsRank({ rows, windowRows, pageRankBy, scanBusy, pairsBusy, loadPaths, showPaths = false, barsByName, cfg, setCfg, pairsMode = false, pairBars, scanOpts, mv: mvIn }: SectionProps & { pairsMode?: boolean }) {
  /** Rows still rebuilding (the scan, or the pair rows in pairs mode): tallies say "updating…". */
  const updating = !!(pairsMode ? pairsBusy : scanBusy);
  // Pairs are price only for now (the section shows a note instead on a metric run).
  const mv = pairsMode ? PRICE_VIEW : mvIn ?? PRICE_VIEW;
  const { swHeader, swHint } = swOf(mv);
  const pct = pctOf(mv), tone = toneOf(mv);
  // Chart says: each stock's (or each pair leg's) own-chart up/down — absolute; the windows are seasonal. Baskets "—".
  const basketNames = useMemo(() => new Set((rows ?? []).filter((r: any) => r.isBasket).map((r: any) => String(r.ticker))), [rows]);
  const { get: dirGet } = useAbsDirection(useMemo(() => dirSymsOf((windowRows ?? []).map((r) => r.ticker).filter((t) => !basketNames.has(t)), pairsMode), [windowRows, basketNames, pairsMode]));
  const dirOf = useCallback<DirGet>((s) => (s && basketNames.has(s) ? null : dirGet(s)), [dirGet, basketNames]);
  const W_FILTER_COLS = useMemo(() => [...wFilterCols(mv), { key: "chart", type: "cat", label: DIRECTION_FILTER_LABEL, get: (p) => dirFilterOf(dirOf, p.row.ticker, pairsMode) } as FilterColumn<RankedPick>], [mv, dirOf, pairsMode]);
  const upWord = mv.words.up.toLowerCase(), downWord = mv.words.down.toLowerCase();
  const studyTickers = useMemo(() => (rows ?? []).filter((r: any) => !r.isBasket && !r.isPair && !r.priceOnly).map((r: any) => String(r.ticker)), [rows]);
  const rankBy: SeasonalRankBy = cfg.wRankBy === "page" ? pageRankBy : cfg.wRankBy;
  const today = useMemo(() => new Date(), []);
  const picks = useMemo(() => {
    const out: Record<SeasonalSide, WinPick[]> = { bull: [], bear: [] };
    for (const row of windowRows ?? []) {
      for (const side of ["bull", "bear"] as SeasonalSide[]) {
        const list = (side === "bull" ? row.bullish : row.bearish) ?? [];
        const qual = list.map((w) => {
          const rel = checkWindowRelevance(w, today, cfg.timing === "soon" ? cfg.soonDays : 366);
          const status = rel ? { live: rel.isActive, startsIn: rel.daysUntilStart, endsIn: rel.daysUntilEnd } : null;
          return { w, status };
        }).filter(({ status }) => cfg.timing === "any" || (!!status && (status.live || (cfg.timing === "soon" && status.startsIn >= 0 && status.startsIn <= cfg.soonDays))));
        if (!qual.length) continue;
        let best = qual[0], bestS = seasonalStrength(qual[0].w, side, rankBy);
        for (const q of qual) { const st = seasonalStrength(q.w, side, rankBy); if (st > bestS) { best = q; bestS = st; } }
        out[side].push({ row, w: best.w, strength: bestS, count: qual.length, status: best.status });
      }
    }
    for (const side of ["bull", "bear"] as SeasonalSide[]) out[side].sort((a, b) => b.strength - a.strength || Math.abs(b.w.tStat) - Math.abs(a.w.tStat));
    return out;
  }, [windowRows, rankBy, cfg.timing, cfg.soonDays, today]);

  // Column filters (shared by both sides) + header sort; # stays the rank-by position.
  const cf = useColumnFilters(W_FILTER_COLS, { persistKey: "perf-seasonal-rank-windows" });
  const [wSortKey, setWSortKey] = usePersistedSort<WSortKey>("seasonal-rank-windows:key", "rank");
  const [wSortAsc, setWSortAsc] = usePersistedSort("seasonal-rank-windows:asc", true);
  const ranked = useMemo(() => ({
    bull: picks.bull.map((p, i): RankedPick => ({ ...p, rank: i + 1 })),
    bear: picks.bear.map((p, i): RankedPick => ({ ...p, rank: i + 1 })),
  }), [picks]);
  const shownBy = useMemo(() => {
    const view = (list: RankedPick[]) => {
      const f = cf.apply(list);
      if (wSortKey === "rank") return wSortAsc ? f : [...f].reverse();
      const get = wSortKey === "chart" ? (p: WinPick) => dirSortOf(dirOf, p.row.ticker, pairsMode) : W_SORT_VAL[wSortKey];
      return [...f].sort((a, b) => {
        const x = get(a), y = get(b);
        if (x === null && y === null) return a.rank - b.rank; if (x === null) return 1; if (y === null) return -1; // nulls sink either way
        const c = typeof x === "string" ? x.localeCompare(String(y)) : (x as number) - (y as number);
        return (wSortAsc ? c : -c) || a.rank - b.rank;
      });
    };
    return { bull: view(ranked.bull), bear: view(ranked.bear) };
  }, [ranked, cf, wSortKey, wSortAsc, dirOf, pairsMode]); // eslint-disable-line react-hooks/exhaustive-deps
  // Hand-offs take the filtered names in rank order.
  const handoff = useMemo(() => ({ bull: cf.apply(ranked.bull), bear: cf.apply(ranked.bear) }), [ranked, cf]); // eslint-disable-line react-hooks/exhaustive-deps
  const allRanked = useMemo(() => [...ranked.bull, ...ranked.bear], [ranked]);

  // Every shown row of both tables, in table order (no cap: docs/eventlab-path-sparklines-plan.md S1).
  const sparkItems = useMemo(() => (showPaths ? (["bull", "bear"] as SeasonalSide[]).flatMap((side) => shownBy[side].map((p) => ({ key: `${p.row.ticker}|${p.w.startMMDD}|${p.w.calendarDays}`, row: p.row as any, startMMDD: p.w.startMMDD, days: p.w.calendarDays ?? 30 }))) : []), [showPaths, shownBy]);
  const srkFmt = (v: number) => (mv.isPrice ? `${v >= 0 ? "+" : ""}${v.toFixed(1)}%` : fmtChange(v, mv.unit, 1));
  // Sparkline click → the large pop-up; ← / → step through that side's table.
  const [dlg, setDlg] = useState<{ side: SeasonalSide; ticker: string } | null>(null);
  const dlgList = dlg ? shownBy[dlg.side] : [];
  const dlgIdx = dlg ? dlgList.findIndex((p) => p.row.ticker === dlg.ticker) : -1;
  const stepDlg = useCallback((dir: -1 | 1) => setDlg((cur) => {
    if (!cur) return cur;
    const list = shownBy[cur.side];
    const nx = list[list.findIndex((p) => p.row.ticker === cur.ticker) + dir];
    return nx ? { side: cur.side, ticker: nx.row.ticker } : cur;
  }), [shownBy]);
  const sparks = useSeasonalSparksLive(sparkItems, barsByName, showPaths, mv.metric, mv.isPrice ? undefined : { mode: mv.mode, scale: mv.spec.scale }, mv.bar);
  const [open, setOpen] = useState<string | null>(null);
  useExpandedSync("seasonal-rank-windows-open", open, setOpen);
  const timingLabel = cfg.timing === "any" ? "" : cfg.timing === "live" ? " · live" : ` · ≤${cfg.soonDays}d`;
  const toWeeklyRanks = () => {
    const bullT = handoff.bull.map((p) => p.row.ticker);
    const bearT = [...handoff.bear].reverse().map((p) => p.row.ticker).filter((t) => !bullT.includes(t));
    const order = [...bullT, ...bearT];
    stashWeeklyRanksImport({ name: `Seasonal windows · ${RANK_BY_LABEL[rankBy]}${timingLabel}`, legs: order, order, pins: [], note: "Event Lab › Seasonal Rank (windows): best bullish first, best bearish last" });
  };
  const csv = () => {
    const head = ["side", "rank", "ticker", "name", "window", "when", "avg_pct", "median_pct", "win_pct", "t", "years", "now_pct", "qualifying_windows", "chart_says"];
    const lines = (["bull", "bear"] as SeasonalSide[]).flatMap((side) => shownBy[side].map((p) => [
      side, p.rank, p.row.ticker, JSON.stringify(p.row.name ?? ""), JSON.stringify(`${p.w.startLabel} → ${p.w.endLabel}`),
      p.status?.live ? `live ${p.status.endsIn}d left` : p.status && p.status.startsIn >= 0 ? `in ${p.status.startsIn}d` : "",
      p.w.avgReturn.toFixed(3), p.w.medianReturn === undefined ? "" : p.w.medianReturn.toFixed(3), p.w.winRate.toFixed(1), p.w.tStat.toFixed(3), p.w.years, p.w.current?.ret ?? "", p.count, JSON.stringify(dirCsvOf(dirOf, p.row.ticker, pairsMode)),
    ].join(",")));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" })); a.download = "seasonal_windows_rank.csv"; a.click();
  };

  // Header text + hover from lib/seasonalWindowColumns (pass the concept); plain `title` text otherwise.
  const wth = (k: WSortKey, text: string, cls = "text-right", title?: string | Hint, concept?: SwConcept) => (
    <th className={`px-1.5 font-medium whitespace-nowrap ${cls}`}>
      <span className="inline-flex items-center gap-0.5">
        <Hinted id={`srk-w-sort-${k}`} hint={concept ? swHint(concept) : title ?? "Click to sort by this column."}><button className="hover:text-foreground" onClick={() => { if (wSortKey === k) setWSortAsc(!wSortAsc); else { setWSortKey(k); setWSortAsc(k === "rank" || k === "ticker" || k === "window" || k === "when"); } }} data-testid={`srk-w-sort-${k}`}>
          <span className={concept ? "whitespace-normal" : undefined}>{text}</span>{wSortKey === k ? (wSortAsc ? " ▲" : " ▼") : ""}
        </button></Hinted>
        {k !== "rank" && <ColumnFilterButton cf={cf} columnKey={k} rows={allRanked} />}
      </span>
    </th>
  );
  // Windowing (both tables): only rows near the view are on the page. Row / open-panel heights
  // are measured from whichever table rendered one.
  const srkGridRef = useRef<HTMLDivElement | null>(null);
  const [srkRowH, setSrkRowH] = useState(27);
  const [srkPanelH, setSrkPanelH] = useState(440);
  // Re-measured only when a row's height can change, one frame after the commit: reading geometry
  // inside the commit forced the whole freshly-mounted view to lay out synchronously.
  const srkPathH = usePathSize().h;
  const srkHasRows = shownBy.bull.length + shownBy.bear.length > 0;
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const root = srkGridRef.current;
      if (!root) return;
      const tr = root.querySelector("tr[data-srow]") as HTMLElement | null;
      if (tr) { const h = Math.round(tr.getBoundingClientRect().height); if (h > 10 && Math.abs(h - srkRowH) > 1) setSrkRowH(h); }
      const pr = root.querySelector("tr[data-spanel]") as HTMLElement | null;
      if (pr) { const h = Math.round(pr.getBoundingClientRect().height); if (h > 50 && Math.abs(h - srkPanelH) > 4) setSrkPanelH(h); }
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [srkHasRows, showPaths, srkPathH, open]);
  const table = (side: SeasonalSide) => {
    const list = shownBy[side];
    const heights = list.map((p) => srkRowH + (open === `${side}:${p.row.ticker}` ? srkPanelH : 0));
    const total = picks[side].length;
    const bull = side === "bull";
    const sideGreen = bull === mv.upGreen;
    return (
      <TableWindow count={list.length} heights={heights} threshold={list.length > 150 ? 0 : Number.POSITIVE_INFINITY} className="min-w-0" testId={`srk-w-${side}`}>{(win) => (<>
        <div className={`px-3 py-1 font-semibold ${sideGreen ? "text-emerald-400" : "text-rose-400"}`}>{pairsMode ? (bull ? "Top bullish pairs (A outperforms B)" : "Top bearish pairs (A underperforms B)") : `Top ${bull ? upWord : downWord} stocks${mv.isPrice ? "" : ` (${mv.metric} ${bull ? "rises" : "falls"})`}`} <span className="text-muted-foreground font-normal">({list.length === total ? total : `${list.length} of ${total}`})</span> <LiveTally counts={tallyLive(list.map((p) => (p.status?.live ? liveTrack(p.w, bull) : null)))} testId={`srk-w-live-tally-${side}`} className="ml-1 font-normal" updating={updating} /></div>
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-muted-foreground border-b border-border"><tr>
            {wth("rank", swHeader("rank"), "text-right", undefined, "rank")}{wth("ticker", pairsMode ? "Pair" : "Ticker", "text-left")}{wth("window", "Best window", "text-left", "The name's strongest qualifying window on this side (picked by the rank-by stat), start → end. Sorts by calendar start date; the filter matches the label text.")}{showPaths && <th className="px-1 text-left"><Hinted id="srk-w-col-path" span hint={{ does: "Average path through the window across finished years.", read: "Ends on the Avg window % value." }}><span>Path</span></Hinted></th>}{wth("when", swHeader("starts"), "text-left", undefined, "starts")}
            {wth("avg", swHeader("avg"), "text-right", undefined, "avg")}{wth("med", swHeader("med"), "text-right", undefined, "med")}{wth("win", swHeader("win"), "text-right", undefined, "win")}{wth("t", swHeader("t"), "text-right", undefined, "t")}{wth("n", swHeader("n"), "text-right", undefined, "n")}
            {wth("now", swHeader("now"), "text-right", undefined, "now")}{wth("course", swHeader("course"), "text-right", undefined, "course")}{wth("rest", swHeader("rest"), "text-right", undefined, "rest")}{wth("chart", DIRECTION_HEADER, "text-left", pairsMode ? pairDirectionHint() : directionHint())}{wth("count", swHeader("count"), "text-right", undefined, "count")}<th />
          </tr></thead>
          <tbody>
            <SpacerRow height={win.padTop} colSpan={16} />
            {list.slice(win.start, win.end).map((p) => {
              const key = `${side}:${p.row.ticker}`;
              const isOpen = open === key;
              const track = p.status?.live ? liveTrack(p.w, bull) ?? "live" : null;
              return (
                <Fragment key={key}>
                  <tr className={`border-b border-border/40 cursor-pointer ${rowHoverClass(track, { hover: "hover:bg-muted/40", open: "bg-muted/40" }, isOpen)}`} onClick={() => setOpen(isOpen ? null : key)} title={track ? LIVE_TITLE[track] : undefined} data-live={track ?? undefined} data-srow="" data-testid={`srk-w-row-${side}-${p.row.ticker}`}>
                    <td className="px-1.5 py-0.5 text-right font-mono text-muted-foreground">{p.rank}</td>
                    <td className="px-1.5 font-mono font-medium" title={p.row.name}>{p.row.ticker}</td>
                    <td className="px-1.5 whitespace-nowrap">{p.w.startLabel} → {p.w.endLabel} <span className="text-muted-foreground">({p.w.calendarDays ?? "?"}d)</span></td>
                    {showPaths && (() => {
                      const dd = p.w.calendarDays ?? 30;
                      return (
                        <td className="px-1">
                          <SparkCell
                            id={`${p.row.ticker}|${p.w.startMMDD}|${p.w.calendarDays}`}
                            q={sparks}
                            testId={`srk-w-spark-${side}-${p.row.ticker}`}
                            none="No finished years for this window"
                            render={(v) => (
                              <Sparkline values={v.mean} overlay={v.live} invert={!bull} fmt={srkFmt} labelAt={(i) => `day ${Math.round((i / (v.mean.length - 1)) * dd)}`}
                                testId={`srk-w-spark-${side}-${p.row.ticker}`} onClick={() => setDlg({ side, ticker: p.row.ticker })}
                                title={`${p.row.ticker} · ${p.w.startLabel} → ${p.w.endLabel} (${dd} days, ${bull ? "bullish" : "bearish"})`} />
                            )}
                          />
                        </td>
                      );
                    })()}
                    <td className="px-1.5 whitespace-nowrap">{p.status?.live ? <span className={sideGreen ? "text-emerald-400" : "text-rose-400"}>live · {p.status.endsIn}d left</span> : p.status && p.status.startsIn >= 0 ? `in ${p.status.startsIn}d` : <span className="text-muted-foreground">—</span>}</td>
                    <td className={`px-1.5 text-right font-mono ${tone(p.w.avgReturn)}`}>{pct(p.w.avgReturn, 1)}</td>
                    <td className="px-1.5 text-right font-mono">{pct(p.w.medianReturn ?? null, 1)}</td>
                    <td className="px-1.5 text-right font-mono">{fmt(p.w.winRate, 0)}</td>
                    <td className="px-1.5 text-right font-mono font-semibold">{fmt(p.w.tStat)}</td>
                    <td className="px-1.5 text-right font-mono">{p.w.years}</td>
                    <td className={`px-1.5 text-right font-mono whitespace-nowrap ${tone(p.w.current?.ret ?? null)}`}>{p.w.current ? pct(p.w.current.ret, 1) : "—"}{track === "against" && <span className="ml-1 px-1 rounded bg-yellow-400/25 text-yellow-900 dark:text-yellow-300 text-[9px] font-semibold font-sans" data-testid={`srk-w-against-${side}-${p.row.ticker}`}>against</span>}{track === "with" && <span className="ml-0.5 text-[9px] text-emerald-400">✓</span>}</td>
                    <td className="px-1.5 text-right whitespace-nowrap" data-testid={`srk-w-course-${side}-${p.row.ticker}`}>{p.w.course ? <CourseBadge course={p.w.course} bull={bull} compact unit={mv.unit} /> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}</td>
                    <td className="px-1.5 text-right">{p.w.course ? <CourseRest course={p.w.course} bull={bull} unit={mv.unit} /> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}</td>
                    <td className="px-1.5" onClick={(e) => e.stopPropagation()}><ChartSaysCell get={dirOf} t={p.row.ticker} pair={pairsMode} testId={`srk-w-chart-says-${side}-${p.row.ticker}`} /></td>
                    <td className="px-1.5 text-right font-mono text-muted-foreground">{p.count}</td>
                    <td className="px-1 whitespace-nowrap" onClick={(e) => e.stopPropagation()}><OpenInChartsButton ticker={p.row.ticker} source="Event Lab · Seasonal Rank" testId={`srk-w-chart-${side}-${p.row.ticker}`} />{loadPaths && <PeriodChartsButton symbol={p.row.ticker} label={`${p.row.ticker} · ${p.w.startLabel} → ${p.w.endLabel} (${bull ? "bullish" : "bearish"})`} source="Event Lab · Seasonal Rank" bullish={bull} load={() => loadPaths(p.row, p.w)} className="ml-1" testId={`srk-w-period-${side}-${p.row.ticker}`} />}</td>
                  </tr>
                  {isOpen && loadPaths && (
                    <tr className="border-b border-border" data-spanel=""><td colSpan={16} className="px-2 py-2 bg-card/30">
                      <SeasonalPathPanel ticker={p.row.ticker} name={p.row.name} window={p.w} direction={bull ? "bullish" : "bearish"} load={() => loadPaths(p.row, p.w)} chartSymbol={p.row.ticker} onClose={() => setOpen(null)} unit={mv.unit} bar={mv.bar} metricKey={mv.isPrice ? "" : `${mv.metric}|${mv.mode}`}
                        onExpand={() => { setOpen(null); setDlg({ side, ticker: p.row.ticker }); }} />
                    </td></tr>
                  )}
                </Fragment>
              );
            })}
            <SpacerRow height={win.padBottom} colSpan={16} />
          </tbody>
        </table>
        {!list.length && total > 0 && <div className="px-3 py-3 text-muted-foreground text-[11px]">No {bull ? upWord : downWord} rows match the column filters.</div>}
        {!total && <div className="px-3 py-3 text-muted-foreground text-[11px]">No stock has a qualifying {bull ? upWord : downWord} window{cfg.timing === "any" ? "" : " with this timing"}.</div>}
      </>)}</TableWindow>
    );
  };

  return (
    <div data-testid="srk-windows">
      <div className="flex items-center gap-2 flex-wrap px-3 py-1.5 border-b border-border bg-card/40">
        <span className="text-[11px] text-muted-foreground">Each {pairsMode ? "pair ratio (A ÷ B)" : "stock"} ranked by its best window from <b className="text-foreground">Seasonal Patterns</b>, using that view's scan settings, window filters, min |t| and Show N.</span>
        <Hinted id="srk-timing"><select value={cfg.timing} onChange={(e) => setCfg({ timing: e.target.value as WindowTiming })} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="srk-timing">
          <option value="any">any window</option>
          <option value="live">live now</option>
          <option value="soon">live or starting soon</option>
        </select></Hinted>
        {cfg.timing === "soon" && <Hinted id="srk-soon-days"><label className="flex items-center gap-1 text-[11px] text-muted-foreground">within<Input type="number" min={1} max={120} value={cfg.soonDays} onChange={(e) => setCfg({ soonDays: Math.max(1, Math.min(120, Math.round(+e.target.value || 14))) })} className="h-6 w-14 text-[11px]" data-testid="srk-soon-days" />days</label></Hinted>}
        <Hinted id="srk-w-rankby"><label className="flex items-center gap-1 text-[11px] text-muted-foreground">rank by
          <select value={cfg.wRankBy} onChange={(e) => setCfg({ wRankBy: e.target.value as SeasonalRankCfg["wRankBy"] })} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="srk-w-rankby">
            <option value="page">as Seasonal Patterns ({RANK_BY_LABEL[pageRankBy]})</option>
            {(Object.keys(RANK_BY_LABEL) as SeasonalRankBy[]).map((k) => <option key={k} value={k}>{RANK_BY_LABEL[k]}</option>)}
          </select></label></Hinted>
        {scanBusy && <span className="flex items-center gap-1 text-muted-foreground"><Loader2 className="w-3 h-3 animate-spin" />scanning…</span>}
        <div className="ml-auto flex items-center gap-1">
          {!pairsMode && <Hinted id="srk-w-weekly"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!handoff.bull.length && !handoff.bear.length} onClick={toWeeklyRanks} data-testid="srk-w-weekly"><ListOrdered className="w-3 h-3 mr-1" />Weekly Ranks</Button></Hinted>}
          {!pairsMode && <Hinted id="srk-w-wall"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!handoff.bull.length} onClick={() => { createWallFromTickers("Seasonal windows · top bullish", handoff.bull.slice(0, 12).map((p) => p.row.ticker)); window.location.hash = "#/walls"; }} data-testid="srk-w-wall"><WallIcon className="w-3 h-3 mr-1" />Wall</Button></Hinted>}
          <Hinted id="srk-w-csv"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!shownBy.bull.length && !shownBy.bear.length} onClick={csv} data-testid="srk-w-csv"><Download className="w-3 h-3 mr-1" />CSV</Button></Hinted>
        </div>
      </div>
      <CourseStudyPanel subject={pairsMode ? "pairs" : "stocks"} tickers={studyTickers} pairBars={pairBars} scanOpts={scanOpts} mv={mv} />
      <div className="px-3 py-1 text-[10px] text-amber-400 dark:text-amber-400/90 border-b border-border" data-testid="srk-w-caveat">These windows are picked from every year of history, so their stats look better than they will trade. Picked on prior years only, the same best windows ranked the REIT universe at rank corr. t ≈ 0.7 (forecast mode › Validate, 2026-11-11).</div>
      <ColumnFilterBar cf={cf} shown={shownBy.bull.length + shownBy.bear.length} total={picks.bull.length + picks.bear.length} className="px-3 py-1 border-b border-border bg-card/30" />
      <div ref={srkGridRef} className="grid grid-cols-1 min-[1680px]:grid-cols-2 gap-x-3">
        {table("bull")}
        {table("bear")}
      </div>
      {dlg && dlgIdx >= 0 && loadPaths && (() => {
        const p = dlgList[dlgIdx];
        return (
          <PathDialog open onClose={() => setDlg(null)} index={dlgIdx} count={dlgList.length} onStep={stepDlg}
            title={`${p.row.ticker} · ${p.w.startLabel} → ${p.w.endLabel} (${dlg.side === "bull" ? "bullish" : "bearish"})`}>
            <SeasonalPathPanel ticker={p.row.ticker} name={p.row.name} window={p.w} direction={dlg.side === "bull" ? "bullish" : "bearish"} load={() => loadPaths(p.row, p.w)} chartSymbol={p.row.ticker}
              onClose={() => setDlg(null)} unit={mv.unit} bar={mv.bar} metricKey={mv.isPrice ? "" : `${mv.metric}|${mv.mode}`} variant="dialog" />
          </PathDialog>
        );
      })()}
    </div>
  );
}

function ForecastRank({ rows, scanRows, cfg, setCfg, filterBar, pairBars, mv = PRICE_VIEW, scanBusy = false }: {
  /** The scan (or pair rows) behind the Course column is still rebuilding: the tally says "updating…". */
  scanBusy?: boolean;
  /** The page's metric + change mode (§3.3): bars, tables, Validate and units follow it. */
  mv?: MetricView;
  /** Pairs mode: each pair's ratio bars (A ÷ B); the scope's stocks are ignored and peers are off. */
  pairBars?: Record<string, Array<{ date: string; close: number }>>;
  /** The page's scope rows (ticker, name, classification fields). */
  rows: any[];
  /** Seasonal Patterns scan rows (for the live / upcoming window columns), when loaded. */
  scanRows?: SeasonalPatternRow[];
  cfg: SeasonalRankCfg;
  setCfg: (p: Partial<SeasonalRankCfg>) => void;
  filterBar?: React.ReactNode;
}) {
  const pairs = !!pairBars;
  const tickers = useMemo(() => (pairBars ? Object.keys(pairBars).filter((k) => (pairBars[k]?.length ?? 0) > 300).sort() : [...new Set(rows.filter((r) => !r.isBasket && !r.isPair).map((r) => String(r.ticker)))]), [rows, pairBars]);
  const rowBy = useMemo(() => new Map(rows.map((r) => [String(r.ticker), r])), [rows]);
  const h = srHorizon(cfg.horizon);
  const { swHeader, swHint, swFilterLabel } = swOf(mv);
  const pct = pctOf(mv), tone = toneOf(mv);
  /** Span change rule for the engine (omitted on price → the price tables, unchanged). */
  const srChange = useMemo(() => (mv.isPrice ? undefined : { mode: mv.mode, scale: mv.spec.scale }), [mv]);
  const uLbl = mv.unit === "%" ? "%" : `(${mv.unit || "chg"})`;

  // ── Load closes (cached per name in lib/seasonalRankSeries) ──
  const [bars, setBars] = useState<Map<string, SRBar[]>>(new Map());
  const [loadProg, setLoadProg] = useState<[number, number] | null>(null);
  const tickKey = tickers.join(",");
  // Weekly / monthly bars (shared/barMode): closes resampled here; the 300-daily-close history
  // floor scales with them.
  const bar = mv.bar ?? "daily";
  const minBars = bar === "daily" ? 300 : barsFor(300, bar);
  // 2W is shorter than a monthly bar (its start and end land on the same bar): not offered on
  // monthly bars, and a saved 2W moves to 1M.
  const horizonsShown = SR_HORIZONS.filter((x) => !(bar === "monthly" && x.key === "2W"));
  useEffect(() => { if (bar === "monthly" && cfg.horizon === "2W") setCfg({ horizon: "1M" }); }, [bar, cfg.horizon]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (pairBars) { setBars(new Map(tickers.map((t) => [t, resampleBars(pairBars[t].filter((b) => b.close > 0), bar)]))); setLoadProg(null); return; }
    let cancelled = false;
    const out = new Map<string, SRBar[]>();
    let i = 0, done = 0;
    setLoadProg([0, tickers.length]);
    const lane = async () => {
      for (;;) {
        const k = i++; if (k >= tickers.length || cancelled) return;
        // The page's metric (price keeps its > 0 filter; a metric keeps every finite value).
        const b = resampleBars(await seasonalBars(tickers[k], mv.metric), bar); if (b.length > minBars) out.set(tickers[k], b);
        done++; if (done % 5 === 0 || done === tickers.length) setLoadProg([done, tickers.length]);
      }
    };
    void Promise.all(Array.from({ length: 8 }, lane)).then(() => { if (!cancelled) { setBars(out); setLoadProg(null); } });
    return () => { cancelled = true; };
  }, [tickKey, pairBars, mv.metric, bar]); // eslint-disable-line react-hooks/exhaustive-deps

  const input = useMemo<SRInput | null>(() => {
    const names = tickers.filter((t) => bars.has(t));
    if (names.length < 2) return null;
    const ids = new Map<string, number>();
    const groups = names.map((t) => {
      if (pairs) return -1;
      if (cfg.peerLevel === "scope") return 0;
      const g = String(rowBy.get(t)?.[cfg.peerLevel] ?? "");
      if (!g) return -1;
      if (!ids.has(g)) ids.set(g, ids.size);
      return ids.get(g)!;
    });
    return { names, bars: names.map((t) => bars.get(t)!), groups, opts: { horizonDays: h.days, minYears: cfg.minYears, lookback: cfg.lookback, shrinkK: cfg.shrinkK, ...(bar !== "daily" ? { bar } : {}) }, peers: pairs ? false : cfg.peers, minPeers: 3, calendarOnly: cfg.calendarOnly, ...(srChange ? { change: srChange } : {}) };
  }, [tickers, bars, rowBy, cfg.peerLevel, cfg.peers, cfg.calendarOnly, cfg.minYears, cfg.lookback, cfg.shrinkK, h.days, pairs, srChange, bar]);

  // ── Rank ──
  const [res, setRes] = useState<SRRankResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!input) { setRes(null); return; }
    const sig = { cancelled: false } as { cancelled: boolean; terminate?: () => void };
    setBusy(true); setErr(null);
    const packed = { ...input, bars: input.bars.map(packBars) };
    runWorker<SRRankResult>("rank", { input: packed, asOf: cfg.asOf || undefined }, () => {}, () => rankSeasonal(input, cfg.asOf || undefined), sig)
      .then((r) => { if (!sig.cancelled) setRes(r); })
      .catch((e) => { if (!sig.cancelled && e.message !== "cancelled") setErr(String(e.message ?? e)); })
      .finally(() => { if (!sig.cancelled) setBusy(false); });
    return () => { sig.cancelled = true; sig.terminate?.(); };
  }, [input, cfg.asOf]);

  // Live / upcoming scan windows per name (from the Seasonal Patterns scan, when loaded).
  const liveBy = useMemo(() => {
    const m = new Map<string, { live: number; liveT: number; liveLabel: string; next: number }>();
    if (!scanRows || !res) return m;
    // "Starting ≤N d" uses the Windows tab's "within N days" setting (cfg.soonDays, default 14).
    for (const r of scanRows) {
      m.set(r.ticker, liveAndUpcomingNet([...(r.bullish ?? []), ...(r.bearish ?? [])] as SeasonalWindow[], res.asOf, cfg.soonDays));
    }
    return m;
  }, [scanRows, res, cfg.soonDays]);

  // Course of each name's strongest live window per side (shared/seasonalScan courseStats, attached by the
  // scan). Only meaningful at the latest date: the scan's live windows are today's.
  type LiveCourse = { c: NonNullable<SeasonalWindow["course"]>; label: string; t: number };
  const courseBy = useMemo(() => {
    const m = new Map<string, { bull?: LiveCourse; bear?: LiveCourse }>();
    if (!scanRows) return m;
    for (const r of scanRows) {
      const e: { bull?: LiveCourse; bear?: LiveCourse } = {};
      for (const [side, list] of [["bull", r.bullish ?? []], ["bear", r.bearish ?? []]] as const) {
        for (const w of list as SeasonalWindow[]) {
          if (!w.course) continue;
          if (!e[side] || Math.abs(w.tStat) > Math.abs(e[side]!.t)) e[side] = { c: w.course, label: `${w.startLabel} → ${w.endLabel}`, t: w.tStat };
        }
      }
      if (e.bull || e.bear) m.set(r.ticker, e);
    }
    return m;
  }, [scanRows]);
  const atLatest = !cfg.asOf;
  /** The live window on the forecast's side (score ≥ 0 → bullish, < 0 → bearish). */
  const courseFor = (v: { ticker: string; r: SRRow }): (LiveCourse & { bull: boolean }) | null => {
    if (!atLatest) return null;
    const e = courseBy.get(v.ticker);
    const bull = (v.r.score ?? 0) >= 0;
    const lc = e?.[bull ? "bull" : "bear"];
    return lc ? { ...lc, bull } : null;
  };

  // Chart says: each stock's (pairs: each leg's) own-chart up/down — absolute; the score is seasonal. lib/useAbsDirection.
  const { get: dirOf } = useAbsDirection(useMemo(() => dirSymsOf(tickers, pairs), [tickers, pairs]));

  interface View { r: SRRow; ticker: string; name: string; group: string; chosen: SRRow["raw"]; exp: number; rank: number }
  const view = useMemo<View[]>(() => {
    if (!res) return [];
    const list = res.rows.map((r) => {
      const meta = rowBy.get(r.name);
      const chosen = r.adj;
      return { r, ticker: r.name, name: String(meta?.name ?? ""), group: cfg.peerLevel === "scope" ? "scope" : String(meta?.[cfg.peerLevel] ?? ""), chosen, exp: chosen.mean, rank: 0 };
    });
    const ordered = [...list].sort((a, b) => (b.r.score ?? -Infinity) - (a.r.score ?? -Infinity));
    ordered.forEach((v, i) => { v.rank = v.r.score === null ? 0 : i + 1; });
    return list;
  }, [res, rowBy, cfg.peerLevel]);

  const expHeader = cfg.peers && cfg.calendarOnly ? `Expected (adj.) ${uLbl}` : cfg.peers ? `Expected vs peers ${uLbl}` : cfg.calendarOnly ? `Expected vs calendar ${uLbl}` : swHeader("exp");
  const filterCols = useMemo<FilterColumn<View>[]>(() => [
    { key: "ticker", type: "text", label: "Ticker", get: (v) => v.ticker },
    { key: "name", type: "text", label: "Name", get: (v) => v.name },
    { key: "group", type: "cat", label: "Peer group", get: (v) => v.group || "(none)" },
    { key: "score", type: "num", label: swFilterLabel("score"), get: (v) => v.r.score },
    { key: "exp", type: "num", label: expHeader, get: (v) => v.exp },
    { key: "raw", type: "num", label: swFilterLabel("raw"), get: (v) => v.r.raw.mean },
    { key: "median", type: "num", label: swFilterLabel("spanMed"), get: (v) => v.chosen.median },
    { key: "win", type: "num", label: swFilterLabel("spanWin"), get: (v) => v.chosen.win },
    { key: "t", type: "num", label: swFilterLabel("spanT"), get: (v) => v.chosen.t },
    { key: "n", type: "num", label: swFilterLabel("spanN"), get: (v) => v.chosen.n },
    { key: "live", type: "num", label: swFilterLabel("live"), get: (v) => liveBy.get(v.ticker)?.live ?? null },
    { key: "next", type: "num", label: swFilterLabel("next", { soonDays: cfg.soonDays }), get: (v) => liveBy.get(v.ticker)?.next ?? null },
    { key: "course", type: "num", label: COURSE_FILTER_LABEL, get: (v) => courseShare(courseFor(v)?.c) },
    { key: "rest", type: "num", label: mv.isPrice ? REST_FILTER_LABEL : swFilterLabel("rest"), get: (v) => courseFor(v)?.c.restMean ?? null },
    { key: "chart", type: "cat", label: DIRECTION_FILTER_LABEL, get: (v) => dirFilterOf(dirOf, v.ticker, pairs) },
  ], [liveBy, courseBy, atLatest, expHeader, cfg.soonDays, mv, dirOf, pairs]); // eslint-disable-line react-hooks/exhaustive-deps
  const cf = useColumnFilters(filterCols, { persistKey: "perf-seasonal-rank" });

  const [sortKey, setSortKey] = usePersistedSort<SortKey>("seasonal-rank:key", "rank");
  const [sortAsc, setSortAsc] = usePersistedSort("seasonal-rank:asc", true);
  const sortVal = (v: View, k: SortKey): number | string | null => {
    switch (k) {
      case "rank": return v.rank || null;
      case "ticker": return v.ticker; case "name": return v.name; case "group": return v.group;
      case "score": return v.r.score; case "exp": return Number.isFinite(v.exp) ? v.exp : null; case "raw": return Number.isFinite(v.r.raw.mean) ? v.r.raw.mean : null;
      case "median": return Number.isFinite(v.chosen.median) ? v.chosen.median : null; case "win": return Number.isFinite(v.chosen.win) ? v.chosen.win : null;
      case "t": return Number.isFinite(v.chosen.t) ? v.chosen.t : null; case "n": return v.chosen.n;
      case "live": return liveBy.get(v.ticker)?.live ?? null; case "next": return liveBy.get(v.ticker)?.next ?? null;
      case "course": return courseShare(courseFor(v)?.c); case "rest": return courseFor(v)?.c.restMean ?? null;
      case "chart": return dirSortOf(dirOf, v.ticker, pairs);
    }
  };
  const shown = useMemo(() => {
    const f = cf.apply(view);
    const s = [...f].sort((a, b) => {
      const x = sortVal(a, sortKey), y = sortVal(b, sortKey);
      if (x === null && y === null) return 0; if (x === null) return 1; if (y === null) return -1; // nulls sink either way
      const c = typeof x === "string" ? x.localeCompare(String(y)) : (x as number) - (y as number);
      return sortAsc ? c : -c;
    });
    return cfg.showN > 0 ? s.slice(0, cfg.showN) : s;
  }, [view, cf, sortKey, sortAsc, cfg.showN, liveBy, courseBy, atLatest, dirOf, pairs]); // eslint-disable-line react-hooks/exhaustive-deps

  const [open, setOpen] = useState<string | null>(null);
  useExpandedSync("seasonal-rank-open", open, setOpen);

  // ── Validate ──
  const [val, setVal] = useState<SRValidateResult | null>(null);
  const [valStage, setValStage] = useState<string | null>(null);
  const [valErr, setValErr] = useState<string | null>(null);
  const valSig = useRef<{ cancelled: boolean; terminate?: () => void } | null>(null);
  const runValidate = () => {
    if (!input) return;
    const vcfg: SRValidateCfg = { ...SR_VALIDATE_DEFAULTS, years: cfg.valYears, withinGroups: cfg.valWithin && cfg.peerLevel !== "scope", mined: cfg.valMined };
    const sig = { cancelled: false } as { cancelled: boolean; terminate?: () => void };
    valSig.current = sig;
    setVal(null); setValErr(null); setValStage("starting");
    runWorker<SRValidateResult>("validate", { input: { ...input, bars: input.bars.map(packBars) }, cfg: vcfg }, (s) => setValStage(s), () => validateSeasonal(input, vcfg), sig)
      .then((r) => { if (!sig.cancelled) setVal(r); })
      .catch((e) => { if (!sig.cancelled && e.message !== "cancelled") setValErr(String(e.message ?? e)); })
      .finally(() => { if (!sig.cancelled) setValStage(null); });
  };
  const cancelValidate = () => { valSig.current && (valSig.current.cancelled = true); valSig.current?.terminate?.(); setValStage(null); };
  useEffect(() => { setVal(null); }, [input]);

  // ── Hand-offs ──
  const ranked = useMemo(() => view.filter((v) => v.r.score !== null).sort((a, b) => b.r.score! - a.r.score!), [view]);
  const label = `Seasonal ${h.key}${cfg.peers ? " vs peers" : ""}${cfg.calendarOnly ? " (calendar)" : ""}`;
  const toWeeklyRanks = () => { const order = ranked.map((v) => v.ticker); stashWeeklyRanksImport({ name: `${label} · ${res?.asOf ?? ""}`, legs: order, order, pins: [], note: "Event Lab › Seasonal Rank" }); };
  const toWall = () => { createWallFromTickers(`${label} · top`, ranked.slice(0, Math.min(12, ranked.length)).map((v) => v.ticker)); window.location.hash = "#/walls"; };
  const csv = () => {
    const head = ["rank", "ticker", "name", "group", "score", "exp_pct", "raw_avg_pct", "median_pct", "win_pct", "t", "years", "live_windows", "next_windows", "course_window", "course_against", "course_finished", "course_of", "course_rest_pct", "chart_says"];
    const lines = shown.map((v) => {
      const lc = courseFor(v);
      const k = lc ? (lc.c.against ? lc.c.recovered : lc.c.held) : "", n = lc ? (lc.c.against ? lc.c.nAgainst : lc.c.nOnTrack) : "";
      return [v.rank || "", v.ticker, JSON.stringify(v.name), JSON.stringify(v.group), fmt(v.r.score, 4), fmt(v.exp, 4), fmt(v.r.raw.mean, 4), fmt(v.chosen.median, 4), fmt(v.chosen.win, 2), fmt(v.chosen.t, 4), v.chosen.n, liveBy.get(v.ticker)?.live ?? "", liveBy.get(v.ticker)?.next ?? "",
        lc ? JSON.stringify(lc.label) : "", lc ? (lc.c.against ? 1 : 0) : "", k, n, lc?.c.restMean != null ? lc.c.restMean.toFixed(4) : "", JSON.stringify(dirCsvOf(dirOf, v.ticker, pairs))].join(",");
    });
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" })); a.download = `seasonal_rank_${h.key}_${res?.asOf ?? ""}.csv`; a.click();
  };

  // Score distribution (so a top score of 0.4 doesn't read as a signal).
  const hist = useMemo(() => {
    const s = view.map((v) => v.r.score).filter((x): x is number => x !== null && Number.isFinite(x));
    const bins = new Array(16).fill(0); // −4 … +4 in 0.5 steps
    for (const x of s) bins[Math.max(0, Math.min(15, Math.floor((x + 4) / 0.5)))]++;
    return { bins, n: s.length, strong: s.filter((x) => Math.abs(x) >= 2).length };
  }, [view]);

  const spanLabel = res ? `${mmddOfDoy(doyIndex(res.asOf))} → +${res.horizonDays}d` : "";
  // Header text + hover from lib/seasonalWindowColumns / CourseBadge (pass a hint); `title` only for the rest.
  const th = (k: SortKey, text: string, cls = "text-right", title?: string, hint?: Hint) => (
    <th className={`px-1.5 py-1 font-medium whitespace-nowrap ${cls}`} title={hint ? undefined : title}>
      <span className="inline-flex items-center gap-0.5">
        <button className="hover:text-foreground" onClick={() => { if (sortKey === k) setSortAsc(!sortAsc); else { setSortKey(k); setSortAsc(k === "rank" || k === "ticker" || k === "name" || k === "group"); } }} data-testid={`srk-sort-${k}`}>
          {hint ? <Hinted id={`srk-col-${k}`} hint={hint} span><span className="whitespace-normal">{text}</span></Hinted> : text}{sortKey === k ? (sortAsc ? " ▲" : " ▼") : ""}
        </button>
        {k !== "rank" && <ColumnFilterButton cf={cf} columnKey={k} rows={view} />}
      </span>
    </th>
  );

  return (
    <div data-testid="srk-forecast" className="text-xs">
      {/* Controls */}
      <div className="flex items-center gap-2 flex-wrap px-3 py-1.5 border-b border-border bg-card/40">
        <Hinted id="srk-horizon"><div className="flex items-center bg-muted rounded p-0.5" data-testid="srk-horizon">
          {horizonsShown.map((x) => (
            <button key={x.key} onClick={() => setCfg({ horizon: x.key })} className={`px-2 py-0.5 rounded text-[11px] ${cfg.horizon === x.key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`} data-testid={`srk-horizon-${x.key}`}>{x.key}</button>
          ))}
        </div></Hinted>
        <Hinted id="srk-peers"><label className={`flex items-center gap-1 text-[11px] ${pairs ? "opacity-50" : ""}`} title={pairs ? "A pair ratio is already one name against another, so peers are off" : undefined}><input type="checkbox" checked={!pairs && cfg.peers} disabled={pairs} onChange={(e) => setCfg({ peers: e.target.checked })} data-testid="srk-peers" /> vs peers</label></Hinted>
        {cfg.peers && !pairs && (
          <Hinted id="srk-peer-level"><select value={cfg.peerLevel} onChange={(e) => setCfg({ peerLevel: e.target.value as PeerLevel })} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="srk-peer-level">
            {PEER_LEVELS.map((p) => <option key={p.v} value={p.v}>{p.label}</option>)}
          </select></Hinted>
        )}
        <Hinted id="srk-calendar"><label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={cfg.calendarOnly} onChange={(e) => setCfg({ calendarOnly: e.target.checked })} data-testid="srk-calendar" /> calendar only</label></Hinted>
        <Hinted id="srk-asof"><label className="flex items-center gap-1 text-[11px] text-muted-foreground">as of
          <Input type="date" value={cfg.asOf} onChange={(e) => setCfg({ asOf: e.target.value })} className="h-6 w-[130px] text-[11px]" data-testid="srk-asof" />
          {cfg.asOf && <button className="text-[10px] underline" onClick={() => setCfg({ asOf: "" })} data-testid="srk-asof-latest">latest</button>}
        </label></Hinted>
        <Hinted id="srk-lookback"><label className="flex items-center gap-1 text-[11px] text-muted-foreground">last
          <Input type="number" min={0} max={40} value={cfg.lookback} onChange={(e) => setCfg({ lookback: Math.max(0, Math.round(+e.target.value || 0)) })} className="h-6 w-12 text-[11px]" data-testid="srk-lookback" />yrs (0 = all)</label></Hinted>
        <Hinted id="srk-min-years"><label className="flex items-center gap-1 text-[11px] text-muted-foreground">min
          <Input type="number" min={3} max={30} value={cfg.minYears} onChange={(e) => setCfg({ minYears: Math.max(3, Math.round(+e.target.value || 5)) })} className="h-6 w-12 text-[11px]" data-testid="srk-min-years" />yrs</label></Hinted>
        <Hinted id="srk-shrink"><label className="flex items-center gap-1 text-[11px] text-muted-foreground">shrink k
          <Input type="number" min={0} max={50} value={cfg.shrinkK} onChange={(e) => setCfg({ shrinkK: Math.max(0, +e.target.value || 0) })} className="h-6 w-12 text-[11px]" data-testid="srk-shrink" /></label></Hinted>
        <Hinted id="srk-show-n"><label className="flex items-center gap-1 text-[11px] text-muted-foreground">show
          <Input type="number" min={0} value={cfg.showN} onChange={(e) => setCfg({ showN: Math.max(0, Math.round(+e.target.value || 0)) })} className="h-6 w-12 text-[11px]" data-testid="srk-show-n" />(0 = all)</label></Hinted>
        {(busy || loadProg) && <span className="flex items-center gap-1 text-muted-foreground" data-testid="srk-busy"><Loader2 className="w-3 h-3 animate-spin" />{loadProg ? `loading ${mv.isPrice ? "prices" : mv.metric} ${loadProg[0]}/${loadProg[1]}` : "ranking…"}</span>}
        <div className="ml-auto flex items-center gap-1">
          {!pairs && <Hinted id="srk-weekly"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!ranked.length} onClick={toWeeklyRanks} data-testid="srk-weekly"><ListOrdered className="w-3 h-3 mr-1" />Weekly Ranks</Button></Hinted>}
          {!pairs && <Hinted id="srk-wall"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!ranked.length} onClick={toWall} data-testid="srk-wall"><WallIcon className="w-3 h-3 mr-1" />Wall</Button></Hinted>}
          <Hinted id="srk-csv"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!shown.length} onClick={csv} data-testid="srk-csv"><Download className="w-3 h-3 mr-1" />CSV</Button></Hinted>
        </div>
      </div>

      {/* What the score is + the distribution */}
      {res && (
        <div className="flex items-center gap-3 flex-wrap px-3 py-1 border-b border-border text-[11px] text-muted-foreground" data-testid="srk-meta">
          <span>{!mv.isPrice && <><b className="text-foreground" data-testid="srk-metric-label">{mv.label}</b> · {tickers.length - (input?.names.length ?? 0) > 0 ? `${tickers.length - (input?.names.length ?? 0)} names with no ${mv.metric} history (≥ 300 values) left out · ` : ""}</>}Span <b className="text-foreground">{spanLabel}</b> as of {res.asOf} · each name scored on <b className="text-foreground">prior years only</b> ({res.firstYear}–{(+res.asOf.slice(0, 4)) - 1}){res.peers ? ` · return minus its ${PEER_LEVELS.find((p) => p.v === cfg.peerLevel)?.label.toLowerCase()} peers (self excluded, ≥ 3)` : " · own return"}{res.calendarOnly ? " · minus each year's average span (calendar only)" : ""} · score = t × √(n / (n + {cfg.shrinkK}))</span>
          <span className="flex items-center gap-1" title="Score distribution across the scope, −4 … +4. |score| ≥ 2 is roughly the bar for one name; with many names a few will clear it by chance.">
            <svg width="96" height="18" data-testid="srk-hist">
              {hist.bins.map((c, i) => { const mx = Math.max(1, ...hist.bins); const hgt = (c / mx) * 16; return <rect key={i} x={i * 6} y={18 - hgt} width={5} height={hgt} fill={i < 4 ? "#f43f5e" : i >= 12 ? "#34d399" : "#64748b"} />; })}
            </svg>
            <span data-testid="srk-strong">{hist.strong} of {hist.n} with |score| ≥ 2</span>
          </span>
          {atLatest && <LiveTally counts={tallyLive(shown.map((v) => trackOfCourse(courseFor(v)?.c)))} noun="names' live windows (forecast side)" expected="the forecast's way" testId="srk-live-tally" updating={busy || !!loadProg || !!scanBusy} />}
        </div>
      )}
      {err && <div className="px-3 py-1 text-rose-400 text-[11px]">{err}</div>}
      {filterBar}
      <ColumnFilterBar cf={cf} shown={shown.length} total={view.length} className="px-3 py-1 border-b border-border bg-card/30" />

      <table className="w-full text-xs" data-testid="srk-table">
        <thead className="sticky top-0 bg-card border-b border-border z-20 text-muted-foreground [&_th]:bg-card">
          <tr>
            {th("rank", swHeader("rank"), "text-right", undefined, FORECAST_RANK_HINT)}
            {th("ticker", "Ticker", "text-left")}
            {th("name", "Name", "text-left")}
            {th("group", "Peer group", "text-left", undefined, { does: "The classification group the name is compared with when 'vs peers' is on (level set by the peer-level picker)." })}
            {th("score", swHeader("score"), "text-right", undefined, swHint("score"))}
            {th("exp", expHeader, "text-right", undefined, swHint("exp"))}
            {th("raw", swHeader("raw"), "text-right", undefined, swHint("raw"))}
            {th("median", swHeader("spanMed"), "text-right", undefined, swHint("spanMed"))}
            {th("win", swHeader("spanWin"), "text-right", undefined, swHint("spanWin"))}
            {th("t", swHeader("spanT"), "text-right", undefined, swHint("spanT"))}
            {th("n", swHeader("spanN"), "text-right", undefined, swHint("spanN"))}
            {th("live", swHeader("live"), "text-right", undefined, swHint("live"))}
            {th("next", swHeader("next", { soonDays: cfg.soonDays }), "text-right", undefined, swHint("next", { soonDays: cfg.soonDays }))}
            {th("course", COURSE_HEADER, "text-right", undefined, FORECAST_COURSE_HINT)}
            {th("rest", mv.isPrice ? REST_HEADER : swHeader("rest"), "text-right", undefined, mv.isPrice ? restHint() : swHint("rest"))}
            {th("chart", DIRECTION_HEADER, "text-left", undefined, pairs ? pairDirectionHint() : directionHint())}
            <th />
          </tr>
        </thead>
        <tbody>
          {shown.map((v) => {
            const lv = liveBy.get(v.ticker);
            const isOpen = open === v.ticker;
            return (
              <Fragment key={v.ticker}>
                <tr className={`border-b border-border/40 hover:bg-muted/40 cursor-pointer ${isOpen ? "bg-muted/40" : ""}`} onClick={() => setOpen(isOpen ? null : v.ticker)} data-testid={`srk-row-${v.ticker}`}>
                  <td className="px-1.5 py-0.5 text-right font-mono text-muted-foreground">{v.rank || "—"}</td>
                  <td className="px-1.5 font-mono font-medium"><span className="inline-flex items-center gap-1">{isOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}{v.ticker}</span></td>
                  <td className="px-1.5 truncate max-w-[220px] text-muted-foreground">{v.name}</td>
                  <td className="px-1.5 truncate max-w-[160px] text-muted-foreground">{v.group || "—"}</td>
                  <td className={`px-1.5 text-right font-mono font-semibold ${tone(v.r.score)}`} data-testid={`srk-score-${v.ticker}`}>{fmt(v.r.score)}</td>
                  <td className={`px-1.5 text-right font-mono ${tone(v.exp)}`}>{pct(v.exp)}</td>
                  <td className={`px-1.5 text-right font-mono ${tone(v.r.raw.mean)}`}>{pct(v.r.raw.mean)}</td>
                  <td className="px-1.5 text-right font-mono">{pct(v.chosen.median)}</td>
                  <td className="px-1.5 text-right font-mono">{fmt(v.chosen.win, 0)}</td>
                  <td className="px-1.5 text-right font-mono">{fmt(v.chosen.t)}</td>
                  <td className="px-1.5 text-right font-mono">{v.chosen.n || "—"}</td>
                  <td className={`px-1.5 text-right font-mono ${tone(lv?.live)}`} title={lv?.liveLabel ? `strongest live: ${lv.liveLabel} (t ${lv.liveT.toFixed(2)})` : undefined}>{lv ? (lv.live > 0 ? `+${lv.live}` : lv.live) : "—"}</td>
                  <td className={`px-1.5 text-right font-mono ${tone(lv?.next)}`}>{lv ? (lv.next > 0 ? `+${lv.next}` : lv.next) : "—"}</td>
                  {(() => {
                    const lc = courseFor(v);
                    const none = !atLatest ? "“Seasonal: on track?” is for today's live windows — clear the as-of date" : `No live ${(v.r.score ?? 0) >= 0 ? "bullish" : "bearish"} window with a reading for this name`;
                    return (
                      <>
                        <td className="px-1.5 text-right whitespace-nowrap" data-testid={`srk-course-${v.ticker}`} title={lc ? `Live window ${lc.label} (t ${lc.t.toFixed(2)})` : none}>
                          {lc ? <CourseBadge course={lc.c} bull={lc.bull} compact unit={mv.unit} /> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}
                        </td>
                        <td className="px-1.5 text-right" data-testid={`srk-rest-${v.ticker}`}>{lc ? <CourseRest course={lc.c} bull={lc.bull} unit={mv.unit} /> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}</td>
                      </>
                    );
                  })()}
                  <td className="px-1.5" onClick={(e) => e.stopPropagation()}><ChartSaysCell get={dirOf} t={v.ticker} pair={pairs} testId={`srk-chart-says-${v.ticker}`} /></td>
                  <td className="px-1" onClick={(e) => e.stopPropagation()}><OpenInChartsButton ticker={v.ticker} source="Event Lab · Seasonal Rank" testId={`srk-chart-${v.ticker}`} /></td>
                </tr>
                {isOpen && res && (
                  <tr className="border-b border-border"><td colSpan={17} className="px-3 py-2 bg-card/30">
                    <RowDetail v={v} asOf={res.asOf} days={res.horizonDays} adjusted={res.peers || res.calendarOnly} bars={bars.get(v.ticker) ?? []} onClose={() => setOpen(null)} mv={mv} />
                  </td></tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {!busy && !loadProg && res && shown.length === 0 && <div className="text-center py-6 text-muted-foreground">No names match the filters.</div>}
      {!busy && !loadProg && !input && <div className="text-center py-6 text-muted-foreground" data-testid="srk-empty">{mv.isPrice ? "Need at least 2 names with ≥ 300 daily closes in scope." : `Need at least 2 names with ≥ 300 values of ${mv.metric} in scope.`}</div>}

      {/* Validate */}
      <div className="border-t border-border px-3 py-2 space-y-1.5" data-testid="srk-validate">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-semibold">Validate</span>
          <span className="text-muted-foreground text-[11px]">walk the score forward: month-end rebalances, forward 1M / 3M returns, rank corr. (Spearman) with Newey-West t, top-minus-bottom fifth</span>
          <Hinted id="srk-val-years"><label className="flex items-center gap-1 text-[11px] text-muted-foreground">years
            <Input type="number" min={2} max={20} value={cfg.valYears} onChange={(e) => setCfg({ valYears: Math.max(2, Math.min(20, Math.round(+e.target.value || 8))) })} className="h-6 w-12 text-[11px]" data-testid="srk-val-years" /></label></Hinted>
          <Hinted id="srk-val-within"><label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={cfg.valWithin} disabled={cfg.peerLevel === "scope"} onChange={(e) => setCfg({ valWithin: e.target.checked })} data-testid="srk-val-within" /> within peer groups</label></Hinted>
          <Hinted id="srk-val-mined"><label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={cfg.valMined} onChange={(e) => setCfg({ valMined: e.target.checked })} data-testid="srk-val-mined" /> + mined windows (in vs out of sample, slower)</label></Hinted>
          {valStage
            ? <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={cancelValidate} data-testid="srk-val-cancel"><Square className="w-3 h-3 mr-1" />Cancel ({valStage}…)</Button>
            : <Hinted id="srk-val-run"><Button size="sm" className="h-6 px-2 text-[11px]" disabled={!input} onClick={runValidate} data-testid="srk-val-run"><Play className="w-3 h-3 mr-1" />Run</Button></Hinted>}
        </div>
        {valErr && <div className="text-rose-400 text-[11px]">{valErr}</div>}
        {val && <ValidateCard val={val} mv={mv} />}
      </div>
    </div>
  );
}

function RowDetail({ v, asOf, days, adjusted, bars, onClose, mv = PRICE_VIEW }: { v: { ticker: string; name: string; r: SRRow; chosen: SRRow["raw"] }; asOf: string; days: number; adjusted: boolean; bars: SRBar[]; onClose: () => void; mv?: MetricView }) {
  const change = mv.isPrice ? undefined : { mode: mv.mode, scale: mv.spec.scale };
  const pct = pctOf(mv);
  const st = v.chosen;
  const years = st.years ?? [], rets = st.rets ?? [];
  const mx = Math.max(1e-9, ...rets.map(Math.abs));
  const startMMDD = mmddOfDoy(doyIndex(asOf));
  const w: SeasonalWindow = {
    startMMDD, endMMDD: mmddOfDoy((doyIndex(asOf) + days) % 366),
    startLabel: new Date(asOf + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }),
    endLabel: `+${days}d`, avgReturn: v.r.raw.mean, winRate: v.r.raw.win, years: v.r.raw.n, tStat: v.r.raw.t, calendarDays: days, medianReturn: v.r.raw.median,
  };
  return (
    <div className="space-y-2" data-testid={`srk-detail-${v.ticker}`}>
      <div className="text-[11px] text-muted-foreground">Prior-year values of the span{adjusted ? " (adjusted: minus peers / the year's average span, per the settings)" : " (own return)"} — what the score is built from:</div>
      <div className="flex items-end gap-1 h-20" data-testid={`srk-years-${v.ticker}`}>
        {rets.map((r, i) => (
          <div key={i} className="flex flex-col items-center justify-end h-full" title={`${years[i]}: ${mv.isPrice ? `${r.toFixed(2)}%` : pct(r)}`}>
            <div style={{ height: `${(Math.abs(r) / mx) * 60}px` }} className={`w-3 ${(r >= 0) === mv.upGreen ? "bg-emerald-500/70" : "bg-rose-500/70"}`} />
            <span className="text-[8px] text-muted-foreground">{String(years[i]).slice(2)}</span>
          </div>
        ))}
      </div>
      {bars.length > (mv.bar && mv.bar !== "daily" ? barsFor(300, mv.bar) : 300) && (
        <SeasonalPathPanel ticker={v.ticker} name={v.name} window={w} direction={v.r.raw.mean >= 0 ? "bullish" : "bearish"}
          load={async () => { const { years: ys, asOf: ao, returnFor } = barsReturnFor(bars, change, mv.bar); return seasonalWindowPaths(ys, returnFor, startMMDD, days, ao); }}
          onClose={onClose} unit={mv.unit} bar={mv.bar} metricKey={mv.isPrice ? "" : `srk|${mv.metric}|${mv.mode}`} />
      )}
    </div>
  );
}

function ValidateCard({ val, mv = PRICE_VIEW }: { val: SRValidateResult; mv?: MetricView }) {
  const lines: Array<{ key: string; label: string; r?: RankValidateResult; note: string }> = [
    { key: "real", label: "Seasonal score", r: val.real, note: "the ranking above, rebuilt at each month-end from prior years only" },
    { key: "placebo", label: "Calendar placebo", r: val.placebo, note: "same returns, each year's calendar rotated at random — any 'edge' here is noise" },
    { key: "rw", label: "Random walks", r: val.randomWalk, note: mv.mode === "level" ? `the whole pipeline on simulated level walks with each name's daily ${mv.metric} change σ` : mv.isPrice ? "the whole pipeline on simulated prices with each name's volatility" : `the whole pipeline on simulated ${mv.metric} paths with each name's volatility` },
    { key: "mined-oos", label: "Mined windows · out of sample", r: val.minedOOS, note: "Seasonal Patterns' best windows found on prior years only" },
    { key: "mined-is", label: "Mined windows · in sample", r: val.minedIS, note: "the same scan seeing every year — the look-ahead the tables imply" },
  ];
  const hs = val.real.summaries;
  const realT = hs[0]?.icT ?? null, placT = val.placebo?.summaries[0]?.icT ?? null;
  const verdict = realT === null ? "Not enough rebalance dates to judge." :
    Math.abs(realT) >= 2 && (placT === null || Math.abs(placT) < 2) ? `The seasonal score ranks this scope at ${hs[0].label} (rank corr. t ${realT.toFixed(2)}) and the placebo doesn't — an edge worth using.`
      : Math.abs(realT) >= 2 ? `Rank corr. t ${realT.toFixed(2)}, but the placebo also clears 2 (t ${placT!.toFixed(2)}): the 'edge' is not specific to the calendar.`
      : `No usable edge: ${hs[0].label} rank corr. t ${realT.toFixed(2)} (|t| < 2). Seasonality doesn't rank this scope on this test.`;
  return (
    <div className="space-y-1" data-testid="srk-val-result">
      <div className="text-[11px]" data-testid="srk-val-verdict"><b>{verdict}</b> <span className="text-muted-foreground">{val.names} names · {val.real.rows.length} rebalances · {(val.ms / 1000).toFixed(1)}s</span></div>
      <RankCorrTable testId="srk-val-table" rowHeader={{ label: "Score", hint: "The seasonal score, then controls run through the same walk-forward test." }}
        horizons={hs.map((x) => x.label)} horizonInHeader stats={["ic", "icT", "icPos", "spread"]} bucket="fifth" periods="rebalances" noteLabel="What it is" spreadUnit={mv.unit}
        rows={lines.filter((l) => l.r).map((l) => ({
          testId: `srk-val-${l.key}`, label: <span className="font-medium whitespace-nowrap">{l.label}</span>, note: l.note,
          cells: l.r!.summaries.map((s) => ({ ic: s.icMean, icT: s.icT, icPos: s.icHit === null ? null : s.icHit * 100, spread: s.lsMean === null ? null : s.lsMean * 100 })),
        }))} />
      <div className="text-[10px] text-muted-foreground">3M horizons on monthly rebalances overlap, so their t uses Newey-West lags and still reads optimistic. Bold = |t| ≥ 2.</div>
    </div>
  );
}
