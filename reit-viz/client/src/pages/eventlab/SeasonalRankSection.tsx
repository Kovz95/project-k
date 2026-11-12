// Seasonal Rank view (Event Lab › Performance › Seasonal Rank) —
// docs/seasonal-rank-plan.md S2/S3.
//
// Ranks the page's scope by a point-in-time seasonal forecast: the same MM-DD
// span (as-of date → +H) over PRIOR years only, scored as a shrunk t-stat of
// the return minus its peers' (shared/seasonalRank). Validate walks that score
// forward (lib/rankValidate) next to two placebos — a calendar-shuffled score
// and the whole pipeline on random walks — and, optionally, the scan's mined
// windows in and out of sample.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Download, ChevronDown, ChevronRight, LayoutGrid as WallIcon, ListOrdered, Play, Square } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Hinted } from "@/components/Hinted";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { CourseBadge, CourseRest, courseShare } from "@/components/CourseBadge";
import { CourseStudyPanel } from "./CourseStudyPanel";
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
import { useSeasonalSparksLive, type BarsByName } from "@/lib/perfPathsData";
import { checkWindowRelevance, seasonalStrength, liveTrack, LIVE_ROW_CLASS, LIVE_TITLE, type SeasonalPatternRow, type SeasonalWindow, type SeasonalRankBy, type SeasonalSide } from "@/lib/seasonalWindows";
import { seasonalWindowPaths, type SeasonalPaths } from "@shared/seasonalScan";
import { SR_HORIZONS, SR_DEFAULTS, barsReturnFor, doyIndex, mmddOfDoy, srHorizon, type SRBar, type SRHorizonKey } from "@shared/seasonalRank";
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

type SortKey = "rank" | "ticker" | "name" | "group" | "score" | "exp" | "raw" | "median" | "win" | "t" | "n" | "live" | "next" | "course" | "rest";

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
      {pairsMode && !props.pairCount ? (
        <div className="px-3 py-4 text-[11px] text-muted-foreground" data-testid="srk-pairs-empty">
          No pair set yet. Use the <b className="text-foreground">Pairs</b> button in the toolbar to pick legs (or a basket / group); every A/B pair of them is scanned for seasonal windows and ranked here.
        </div>
      ) : pairsMode && props.pairsBusy && !(props.pairRows?.length) ? (
        <div className="px-3 py-4 text-[11px] text-muted-foreground flex items-center gap-1" data-testid="srk-pairs-busy"><Loader2 className="w-3 h-3 animate-spin" />Scanning {props.pairCount?.toLocaleString()} pair ratios…</div>
      ) : cfg.mode === "windows"
        ? <WindowsRank {...props} windowRows={pairsMode ? props.pairRows : props.windowRows} pairsMode={pairsMode} />
        : <ForecastRank rows={props.rows} scanRows={pairsMode ? props.pairRows : props.scanRows} cfg={cfg} setCfg={setCfg} pairBars={pairsMode ? props.pairBars : undefined} />}
    </div>
  );
}

// ─── Windows mode ─────────────────────────────────────────────────────────────
// Every stock's windows exactly as Seasonal Patterns shows them (scan settings,
// window filters, min |t|, rank-by, Show N), optionally only those live now /
// starting soon; each stock ranked by its BEST such window, bullish and
// bearish lists apart.

interface WinPick { row: SeasonalPatternRow; w: SeasonalWindow; strength: number; count: number; status: { live: boolean; startsIn: number; endsIn: number } | null }

const RANK_BY_LABEL: Record<SeasonalRankBy, string> = { t: "t-stat", avg: "Avg %", med: "Median %", win: "Win %" };

type WSortKey = "rank" | "ticker" | "window" | "days" | "when" | "avg" | "med" | "win" | "t" | "n" | "now" | "course" | "rest" | "count";
type RankedPick = WinPick & { rank: number };
/** Days until the window starts (0 = live now); null when neither. */
const whenDays = (p: WinPick): number | null => (p.status?.live ? 0 : p.status && p.status.startsIn >= 0 ? p.status.startsIn : null);
const finite = (x: number | null | undefined) => (x != null && Number.isFinite(x) ? x : null);
const W_SORT_VAL: Record<Exclude<WSortKey, "rank">, (p: WinPick) => number | string | null> = {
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
const W_FILTER_COLS: FilterColumn<RankedPick>[] = [
  { key: "ticker", type: "text", label: "Ticker", get: (p) => String(p.row.ticker) },
  { key: "window", type: "text", label: "Best window", get: (p) => `${p.w.startLabel} → ${p.w.endLabel}` },
  { key: "days", type: "num", label: "Window days", get: (p) => p.w.calendarDays ?? null },
  { key: "when", type: "num", label: "Days until start (0 = live)", get: whenDays },
  { key: "avg", type: "num", label: "Avg %", get: (p) => finite(p.w.avgReturn) },
  { key: "med", type: "num", label: "Median %", get: (p) => finite(p.w.medianReturn) },
  { key: "win", type: "num", label: "Win %", get: (p) => finite(p.w.winRate) },
  { key: "t", type: "num", label: "t", get: (p) => finite(p.w.tStat) },
  { key: "n", type: "num", label: "Years", get: (p) => p.w.years },
  { key: "now", type: "num", label: "Now %", get: (p) => finite(p.w.current?.ret) },
  { key: "course", type: "num", label: "Course: % of past years in the same spot that finished the pattern's way", get: (p) => courseShare(p.w.course) },
  { key: "rest", type: "num", label: "Rest of window avg % (past years in the same spot)", get: (p) => finite(p.w.course?.restMean) },
  { key: "count", type: "num", label: "Qualifying windows", get: (p) => p.count },
];

function WindowsRank({ rows, windowRows, pageRankBy, scanBusy, loadPaths, showPaths = false, barsByName, cfg, setCfg, pairsMode = false, pairBars, scanOpts }: SectionProps & { pairsMode?: boolean }) {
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
  const [wSortKey, setWSortKey] = useState<WSortKey>("rank");
  const [wSortAsc, setWSortAsc] = useState(true);
  const ranked = useMemo(() => ({
    bull: picks.bull.map((p, i): RankedPick => ({ ...p, rank: i + 1 })),
    bear: picks.bear.map((p, i): RankedPick => ({ ...p, rank: i + 1 })),
  }), [picks]);
  const shownBy = useMemo(() => {
    const view = (list: RankedPick[]) => {
      const f = cf.apply(list);
      if (wSortKey === "rank") return wSortAsc ? f : [...f].reverse();
      const get = W_SORT_VAL[wSortKey];
      return [...f].sort((a, b) => {
        const x = get(a), y = get(b);
        if (x === null && y === null) return a.rank - b.rank; if (x === null) return 1; if (y === null) return -1; // nulls sink either way
        const c = typeof x === "string" ? x.localeCompare(String(y)) : (x as number) - (y as number);
        return (wSortAsc ? c : -c) || a.rank - b.rank;
      });
    };
    return { bull: view(ranked.bull), bear: view(ranked.bear) };
  }, [ranked, cf, wSortKey, wSortAsc]); // eslint-disable-line react-hooks/exhaustive-deps
  // Hand-offs take the filtered names in rank order.
  const handoff = useMemo(() => ({ bull: cf.apply(ranked.bull), bear: cf.apply(ranked.bear) }), [ranked, cf]); // eslint-disable-line react-hooks/exhaustive-deps
  const allRanked = useMemo(() => [...ranked.bull, ...ranked.bear], [ranked]);

  const sparkItems = useMemo(() => (showPaths ? (["bull", "bear"] as SeasonalSide[]).flatMap((side) => picks[side].slice(0, 200).map((p) => ({ key: `${p.row.ticker}|${p.w.startMMDD}|${p.w.calendarDays}`, row: p.row as any, startMMDD: p.w.startMMDD, days: p.w.calendarDays ?? 30 }))) : []), [showPaths, picks]);
  const sparks = useSeasonalSparksLive(sparkItems, barsByName, showPaths);
  const [open, setOpen] = useState<string | null>(null);
  const timingLabel = cfg.timing === "any" ? "" : cfg.timing === "live" ? " · live" : ` · ≤${cfg.soonDays}d`;
  const toWeeklyRanks = () => {
    const bullT = handoff.bull.map((p) => p.row.ticker);
    const bearT = [...handoff.bear].reverse().map((p) => p.row.ticker).filter((t) => !bullT.includes(t));
    const order = [...bullT, ...bearT];
    stashWeeklyRanksImport({ name: `Seasonal windows · ${RANK_BY_LABEL[rankBy]}${timingLabel}`, legs: order, order, pins: [], note: "Event Lab › Seasonal Rank (windows): best bullish first, best bearish last" });
  };
  const csv = () => {
    const head = ["side", "rank", "ticker", "name", "window", "when", "avg_pct", "median_pct", "win_pct", "t", "years", "now_pct", "qualifying_windows"];
    const lines = (["bull", "bear"] as SeasonalSide[]).flatMap((side) => shownBy[side].map((p) => [
      side, p.rank, p.row.ticker, JSON.stringify(p.row.name ?? ""), JSON.stringify(`${p.w.startLabel} → ${p.w.endLabel}`),
      p.status?.live ? `live ${p.status.endsIn}d left` : p.status && p.status.startsIn >= 0 ? `in ${p.status.startsIn}d` : "",
      p.w.avgReturn.toFixed(3), p.w.medianReturn === undefined ? "" : p.w.medianReturn.toFixed(3), p.w.winRate.toFixed(1), p.w.tStat.toFixed(3), p.w.years, p.w.current?.ret ?? "", p.count,
    ].join(",")));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" })); a.download = "seasonal_windows_rank.csv"; a.click();
  };

  const wth = (k: WSortKey, text: string, cls = "text-right", title?: string) => (
    <th className={`px-1.5 font-medium whitespace-nowrap ${cls}`} title={title}>
      <span className="inline-flex items-center gap-0.5">
        <button className="hover:text-foreground" onClick={() => { if (wSortKey === k) setWSortAsc(!wSortAsc); else { setWSortKey(k); setWSortAsc(k === "rank" || k === "ticker" || k === "window" || k === "when"); } }} data-testid={`srk-w-sort-${k}`}>
          {text}{wSortKey === k ? (wSortAsc ? " ▲" : " ▼") : ""}
        </button>
        {k !== "rank" && <ColumnFilterButton cf={cf} columnKey={k} rows={allRanked} />}
      </span>
    </th>
  );
  const table = (side: SeasonalSide) => {
    const list = shownBy[side];
    const total = picks[side].length;
    const bull = side === "bull";
    return (
      <div className="min-w-0 overflow-x-auto" data-testid={`srk-w-${side}`}>
        <div className={`px-3 py-1 font-semibold ${bull ? "text-emerald-400" : "text-rose-400"}`}>{pairsMode ? (bull ? "Top bullish pairs (A outperforms B)" : "Top bearish pairs (A underperforms B)") : bull ? "Top bullish stocks" : "Top bearish stocks"} <span className="text-muted-foreground font-normal">({list.length === total ? total : `${list.length} of ${total}`})</span></div>
        <table className="w-full text-xs">
          <thead className="text-muted-foreground border-b border-border"><tr>
            {wth("rank", "#", "text-right", "Rank by the rank-by stat (click to reverse)")}{wth("ticker", pairsMode ? "Pair" : "Ticker", "text-left")}{wth("window", "Best window", "text-left", "Sorts by calendar start date; filter on the label")}{showPaths && <th className="px-1 text-left" title="Average path through the window across finished years (ends on Avg)">Path</th>}{wth("when", "When", "text-left", "Days until the window starts (0 = live now)")}
            {wth("avg", "Avg")}{wth("med", "Med")}{wth("win", "Win", "text-right", "Side-aware: % of years on the window's side")}{wth("t", "t")}{wth("n", "N")}
            {wth("now", "Now", "text-right", "Live window: return from its start to the last close")}{wth("course", "Course", "text-right", "Live windows: of the past years that were on the same side as this year by the same day, how many finished the pattern's way (↺ = this year is against, ✓ = on track)")}{wth("rest", "Rest", "text-right", "Average return over the rest of the window for those past years")}{wth("count", "#W", "text-right", "Qualifying windows this stock has on this side")}<th />
          </tr></thead>
          <tbody>
            {list.map((p) => {
              const key = `${side}:${p.row.ticker}`;
              const isOpen = open === key;
              const track = p.status?.live ? liveTrack(p.w, bull) ?? "live" : null;
              return (
                <Fragment key={key}>
                  <tr className={`border-b border-border/40 hover:bg-muted/40 cursor-pointer ${track ? LIVE_ROW_CLASS[track] : ""} ${isOpen ? "bg-muted/40" : ""}`} onClick={() => setOpen(isOpen ? null : key)} title={track ? LIVE_TITLE[track] : undefined} data-live={track ?? undefined} data-testid={`srk-w-row-${side}-${p.row.ticker}`}>
                    <td className="px-1.5 py-0.5 text-right font-mono text-muted-foreground">{p.rank}</td>
                    <td className="px-1.5 font-mono font-medium" title={p.row.name}>{p.row.ticker}</td>
                    <td className="px-1.5 whitespace-nowrap">{p.w.startLabel} → {p.w.endLabel} <span className="text-muted-foreground">({p.w.calendarDays ?? "?"}d)</span></td>
                    {showPaths && (() => {
                      const v = sparks.get(`${p.row.ticker}|${p.w.startMMDD}|${p.w.calendarDays}`);
                      const dd = p.w.calendarDays ?? 30;
                      return <td className="px-1">{v === undefined ? <span className="inline-block w-[84px] h-[18px] rounded bg-muted/30 animate-pulse" /> : v === null ? <span className="text-[9px] text-muted-foreground">—</span> : <Sparkline values={v.mean} overlay={v.live} zoom invert={!bull} labelAt={(i) => `day ${Math.round((i / (v.mean.length - 1)) * dd)}`} testId={`srk-w-spark-${side}-${p.row.ticker}`} />}</td>;
                    })()}
                    <td className="px-1.5 whitespace-nowrap">{p.status?.live ? <span className={bull ? "text-emerald-400" : "text-rose-400"}>live · {p.status.endsIn}d left</span> : p.status && p.status.startsIn >= 0 ? `in ${p.status.startsIn}d` : <span className="text-muted-foreground">—</span>}</td>
                    <td className={`px-1.5 text-right font-mono ${tone(p.w.avgReturn)}`}>{pct(p.w.avgReturn, 1)}</td>
                    <td className="px-1.5 text-right font-mono">{pct(p.w.medianReturn ?? null, 1)}</td>
                    <td className="px-1.5 text-right font-mono">{fmt(p.w.winRate, 0)}</td>
                    <td className="px-1.5 text-right font-mono font-semibold">{fmt(p.w.tStat)}</td>
                    <td className="px-1.5 text-right font-mono">{p.w.years}</td>
                    <td className={`px-1.5 text-right font-mono whitespace-nowrap ${tone(p.w.current?.ret ?? null)}`}>{p.w.current ? pct(p.w.current.ret, 1) : "—"}{track === "against" && <span className="ml-1 px-1 rounded bg-yellow-400/25 text-yellow-300 text-[9px] font-semibold font-sans" data-testid={`srk-w-against-${side}-${p.row.ticker}`}>against</span>}{track === "with" && <span className="ml-0.5 text-[9px] text-emerald-400">✓</span>}</td>
                    <td className="px-1.5 text-right whitespace-nowrap" data-testid={`srk-w-course-${side}-${p.row.ticker}`}>{p.w.course ? <CourseBadge course={p.w.course} bull={bull} compact /> : <span className="text-muted-foreground/50">—</span>}</td>
                    <td className="px-1.5 text-right">{p.w.course ? <CourseRest course={p.w.course} bull={bull} /> : <span className="text-muted-foreground/50">—</span>}</td>
                    <td className="px-1.5 text-right font-mono text-muted-foreground">{p.count}</td>
                    <td className="px-1 whitespace-nowrap" onClick={(e) => e.stopPropagation()}><OpenInChartsButton ticker={p.row.ticker} source="Event Lab · Seasonal Rank" testId={`srk-w-chart-${side}-${p.row.ticker}`} />{loadPaths && <PeriodChartsButton symbol={p.row.ticker} label={`${p.row.ticker} · ${p.w.startLabel} → ${p.w.endLabel} (${bull ? "bullish" : "bearish"})`} source="Event Lab · Seasonal Rank" bullish={bull} load={() => loadPaths(p.row, p.w)} className="ml-1" testId={`srk-w-period-${side}-${p.row.ticker}`} />}</td>
                  </tr>
                  {isOpen && loadPaths && (
                    <tr className="border-b border-border"><td colSpan={15} className="px-2 py-2 bg-card/30">
                      <SeasonalPathPanel ticker={p.row.ticker} name={p.row.name} window={p.w} direction={bull ? "bullish" : "bearish"} load={() => loadPaths(p.row, p.w)} chartSymbol={p.row.ticker} onClose={() => setOpen(null)} />
                    </td></tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        {!list.length && total > 0 && <div className="px-3 py-3 text-muted-foreground text-[11px]">No {bull ? "bullish" : "bearish"} rows match the column filters.</div>}
        {!total && <div className="px-3 py-3 text-muted-foreground text-[11px]">No stock has a qualifying {bull ? "bullish" : "bearish"} window{cfg.timing === "any" ? "" : " with this timing"}.</div>}
      </div>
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
      <CourseStudyPanel subject={pairsMode ? "pairs" : "stocks"} tickers={studyTickers} pairBars={pairBars} scanOpts={scanOpts} />
      <div className="px-3 py-1 text-[10px] text-amber-400/90 border-b border-border" data-testid="srk-w-caveat">These windows are picked from every year of history, so their stats look better than they will trade. Picked on prior years only, the same best windows ranked the REIT universe at IC t ≈ 0.7 (forecast mode › Validate, 2026-11-11).</div>
      <ColumnFilterBar cf={cf} shown={shownBy.bull.length + shownBy.bear.length} total={picks.bull.length + picks.bear.length} className="px-3 py-1 border-b border-border bg-card/30" />
      <div className="grid grid-cols-1 min-[1680px]:grid-cols-2 gap-x-3">
        {table("bull")}
        {table("bear")}
      </div>
    </div>
  );
}

function ForecastRank({ rows, scanRows, cfg, setCfg, filterBar, pairBars }: {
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

  // ── Load closes (cached per name in lib/seasonalRankSeries) ──
  const [bars, setBars] = useState<Map<string, SRBar[]>>(new Map());
  const [loadProg, setLoadProg] = useState<[number, number] | null>(null);
  const tickKey = tickers.join(",");
  useEffect(() => {
    if (pairBars) { setBars(new Map(tickers.map((t) => [t, pairBars[t].filter((b) => b.close > 0)]))); setLoadProg(null); return; }
    let cancelled = false;
    const out = new Map<string, SRBar[]>();
    let i = 0, done = 0;
    setLoadProg([0, tickers.length]);
    const lane = async () => {
      for (;;) {
        const k = i++; if (k >= tickers.length || cancelled) return;
        const b = await seasonalBars(tickers[k]); if (b.length > 300) out.set(tickers[k], b);
        done++; if (done % 5 === 0 || done === tickers.length) setLoadProg([done, tickers.length]);
      }
    };
    void Promise.all(Array.from({ length: 8 }, lane)).then(() => { if (!cancelled) { setBars(out); setLoadProg(null); } });
    return () => { cancelled = true; };
  }, [tickKey, pairBars]); // eslint-disable-line react-hooks/exhaustive-deps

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
    return { names, bars: names.map((t) => bars.get(t)!), groups, opts: { horizonDays: h.days, minYears: cfg.minYears, lookback: cfg.lookback, shrinkK: cfg.shrinkK }, peers: pairs ? false : cfg.peers, minPeers: 3, calendarOnly: cfg.calendarOnly };
  }, [tickers, bars, rowBy, cfg.peerLevel, cfg.peers, cfg.calendarOnly, cfg.minYears, cfg.lookback, cfg.shrinkK, h.days, pairs]);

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
    const asDoy = doyIndex(res.asOf);
    for (const r of scanRows) {
      let live = 0, liveT = 0, liveLabel = "", next = 0;
      for (const w of [...(r.bullish ?? []), ...(r.bearish ?? [])] as SeasonalWindow[]) {
        const sd = doyIndex(`2000-${w.startMMDD}`);
        const into = (asDoy - sd + 366) % 366;
        const len = w.calendarDays ?? 30;
        if (into < len) { live += Math.sign(w.avgReturn); if (Math.abs(w.tStat) > Math.abs(liveT)) { liveT = w.tStat; liveLabel = `${w.startLabel} → ${w.endLabel}`; } }
        else if ((sd - asDoy + 366) % 366 <= 14) next += Math.sign(w.avgReturn);
      }
      m.set(r.ticker, { live, liveT, liveLabel, next });
    }
    return m;
  }, [scanRows, res]);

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

  const filterCols = useMemo<FilterColumn<View>[]>(() => [
    { key: "ticker", type: "text", label: "Ticker", get: (v) => v.ticker },
    { key: "name", type: "text", label: "Name", get: (v) => v.name },
    { key: "group", type: "cat", label: "Peer group", get: (v) => v.group || "(none)" },
    { key: "score", type: "num", label: "Score (shrunk t)", get: (v) => v.r.score },
    { key: "exp", type: "num", label: "Exp. %", get: (v) => v.exp },
    { key: "raw", type: "num", label: "Raw avg %", get: (v) => v.r.raw.mean },
    { key: "median", type: "num", label: "Median %", get: (v) => v.chosen.median },
    { key: "win", type: "num", label: "Win %", get: (v) => v.chosen.win },
    { key: "t", type: "num", label: "t", get: (v) => v.chosen.t },
    { key: "n", type: "num", label: "Years", get: (v) => v.chosen.n },
    { key: "live", type: "num", label: "Live scan windows (+bull / −bear)", get: (v) => liveBy.get(v.ticker)?.live ?? null },
    { key: "next", type: "num", label: "Windows starting ≤ 14d (+bull / −bear)", get: (v) => liveBy.get(v.ticker)?.next ?? null },
    { key: "course", type: "num", label: "Course: % of past years in the same spot that finished the way (strongest live window on the forecast's side)", get: (v) => courseShare(courseFor(v)?.c) },
    { key: "rest", type: "num", label: "Rest of that live window, avg % (past years in the same spot)", get: (v) => courseFor(v)?.c.restMean ?? null },
  ], [liveBy, courseBy, atLatest]); // eslint-disable-line react-hooks/exhaustive-deps
  const cf = useColumnFilters(filterCols, { persistKey: "perf-seasonal-rank" });

  const [sortKey, setSortKey] = useState<SortKey>("rank");
  const [sortAsc, setSortAsc] = useState(true);
  const sortVal = (v: View, k: SortKey): number | string | null => {
    switch (k) {
      case "rank": return v.rank || null;
      case "ticker": return v.ticker; case "name": return v.name; case "group": return v.group;
      case "score": return v.r.score; case "exp": return Number.isFinite(v.exp) ? v.exp : null; case "raw": return Number.isFinite(v.r.raw.mean) ? v.r.raw.mean : null;
      case "median": return Number.isFinite(v.chosen.median) ? v.chosen.median : null; case "win": return Number.isFinite(v.chosen.win) ? v.chosen.win : null;
      case "t": return Number.isFinite(v.chosen.t) ? v.chosen.t : null; case "n": return v.chosen.n;
      case "live": return liveBy.get(v.ticker)?.live ?? null; case "next": return liveBy.get(v.ticker)?.next ?? null;
      case "course": return courseShare(courseFor(v)?.c); case "rest": return courseFor(v)?.c.restMean ?? null;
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
  }, [view, cf, sortKey, sortAsc, cfg.showN, liveBy, courseBy, atLatest]); // eslint-disable-line react-hooks/exhaustive-deps

  const [open, setOpen] = useState<string | null>(null);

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
    const head = ["rank", "ticker", "name", "group", "score", "exp_pct", "raw_avg_pct", "median_pct", "win_pct", "t", "years", "live_windows", "next_windows", "course_window", "course_against", "course_finished", "course_of", "course_rest_pct"];
    const lines = shown.map((v) => {
      const lc = courseFor(v);
      const k = lc ? (lc.c.against ? lc.c.recovered : lc.c.held) : "", n = lc ? (lc.c.against ? lc.c.nAgainst : lc.c.nOnTrack) : "";
      return [v.rank || "", v.ticker, JSON.stringify(v.name), JSON.stringify(v.group), fmt(v.r.score, 4), fmt(v.exp, 4), fmt(v.r.raw.mean, 4), fmt(v.chosen.median, 4), fmt(v.chosen.win, 2), fmt(v.chosen.t, 4), v.chosen.n, liveBy.get(v.ticker)?.live ?? "", liveBy.get(v.ticker)?.next ?? "",
        lc ? JSON.stringify(lc.label) : "", lc ? (lc.c.against ? 1 : 0) : "", k, n, lc?.c.restMean != null ? lc.c.restMean.toFixed(4) : ""].join(",");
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
  const th = (k: SortKey, text: string, cls = "text-right", title?: string) => (
    <th className={`px-1.5 py-1 font-medium whitespace-nowrap ${cls}`} title={title}>
      <span className="inline-flex items-center gap-0.5">
        <button className="hover:text-foreground" onClick={() => { if (sortKey === k) setSortAsc(!sortAsc); else { setSortKey(k); setSortAsc(k === "rank" || k === "ticker" || k === "name" || k === "group"); } }} data-testid={`srk-sort-${k}`}>
          {text}{sortKey === k ? (sortAsc ? " ▲" : " ▼") : ""}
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
          {SR_HORIZONS.map((x) => (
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
        {(busy || loadProg) && <span className="flex items-center gap-1 text-muted-foreground" data-testid="srk-busy"><Loader2 className="w-3 h-3 animate-spin" />{loadProg ? `loading prices ${loadProg[0]}/${loadProg[1]}` : "ranking…"}</span>}
        <div className="ml-auto flex items-center gap-1">
          {!pairs && <Hinted id="srk-weekly"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!ranked.length} onClick={toWeeklyRanks} data-testid="srk-weekly"><ListOrdered className="w-3 h-3 mr-1" />Weekly Ranks</Button></Hinted>}
          {!pairs && <Hinted id="srk-wall"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!ranked.length} onClick={toWall} data-testid="srk-wall"><WallIcon className="w-3 h-3 mr-1" />Wall</Button></Hinted>}
          <Hinted id="srk-csv"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!shown.length} onClick={csv} data-testid="srk-csv"><Download className="w-3 h-3 mr-1" />CSV</Button></Hinted>
        </div>
      </div>

      {/* What the score is + the distribution */}
      {res && (
        <div className="flex items-center gap-3 flex-wrap px-3 py-1 border-b border-border text-[11px] text-muted-foreground" data-testid="srk-meta">
          <span>Span <b className="text-foreground">{spanLabel}</b> as of {res.asOf} · each name scored on <b className="text-foreground">prior years only</b> ({res.firstYear}–{(+res.asOf.slice(0, 4)) - 1}){res.peers ? ` · return minus its ${PEER_LEVELS.find((p) => p.v === cfg.peerLevel)?.label.toLowerCase()} peers (self excluded, ≥ 3)` : " · own return"}{res.calendarOnly ? " · minus each year's average span (calendar only)" : ""} · score = t × √(n / (n + {cfg.shrinkK}))</span>
          <span className="flex items-center gap-1" title="Score distribution across the scope, −4 … +4. |score| ≥ 2 is roughly the bar for one name; with many names a few will clear it by chance.">
            <svg width="96" height="18" data-testid="srk-hist">
              {hist.bins.map((c, i) => { const mx = Math.max(1, ...hist.bins); const hgt = (c / mx) * 16; return <rect key={i} x={i * 6} y={18 - hgt} width={5} height={hgt} fill={i < 4 ? "#f43f5e" : i >= 12 ? "#34d399" : "#64748b"} />; })}
            </svg>
            <span data-testid="srk-strong">{hist.strong} of {hist.n} with |score| ≥ 2</span>
          </span>
        </div>
      )}
      {err && <div className="px-3 py-1 text-rose-400 text-[11px]">{err}</div>}
      {filterBar}
      <ColumnFilterBar cf={cf} shown={shown.length} total={view.length} className="px-3 py-1 border-b border-border bg-card/30" />

      <table className="w-full text-xs" data-testid="srk-table">
        <thead className="sticky top-0 bg-card border-b border-border z-10 text-muted-foreground">
          <tr>
            {th("rank", "#", "text-right")}
            {th("ticker", "Ticker", "text-left")}
            {th("name", "Name", "text-left")}
            {th("group", "Peer group", "text-left")}
            {th("score", "Score", "text-right", "Shrunk t-stat of the span's prior-years return (excess vs peers when on). Higher = better seasonal edge for the next span.")}
            {th("exp", cfg.peers || cfg.calendarOnly ? "Exp. (adj.)" : "Exp. %", "text-right", "Average prior-years value of the score basis: the span's return, minus the peer mean ('vs peers') and minus that year's average span ('calendar only')")}
            {th("raw", "Raw avg %", "text-right", "The name's own average return over the span, before peers")}
            {th("median", "Median %")}
            {th("win", "Win %", "text-right", "Side-aware: % of years on the average's side (the Seasonal Patterns rule)")}
            {th("t", "t")}
            {th("n", "Years")}
            {th("live", "Live", "text-right", "Seasonal Patterns windows open on the as-of date: + bullish / − bearish (net), strongest named on hover")}
            {th("next", "Next ≤14d", "text-right", "Windows starting within 14 days: + bullish / − bearish (net)")}
            {th("course", "Course", "text-right", "The strongest live Seasonal Patterns window on the forecast's side (score ≥ 0 → bullish, < 0 → bearish): of the past years on the same side by the same day, how many finished its way (↺ = this year is against, ✓ = on track). Latest date only.")}
            {th("rest", "Rest", "text-right", "Average return over the rest of that window for those past years")}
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
                    const none = !atLatest ? "Course is for today's live windows — clear the as-of date" : `No live ${(v.r.score ?? 0) >= 0 ? "bullish" : "bearish"} window with a reading for this name`;
                    return (
                      <>
                        <td className="px-1.5 text-right whitespace-nowrap" data-testid={`srk-course-${v.ticker}`} title={lc ? `Live window ${lc.label} (t ${lc.t.toFixed(2)})` : none}>
                          {lc ? <CourseBadge course={lc.c} bull={lc.bull} compact /> : <span className="text-muted-foreground/50">—</span>}
                        </td>
                        <td className="px-1.5 text-right" data-testid={`srk-rest-${v.ticker}`}>{lc ? <CourseRest course={lc.c} bull={lc.bull} /> : <span className="text-muted-foreground/50">—</span>}</td>
                      </>
                    );
                  })()}
                  <td className="px-1" onClick={(e) => e.stopPropagation()}><OpenInChartsButton ticker={v.ticker} source="Event Lab · Seasonal Rank" testId={`srk-chart-${v.ticker}`} /></td>
                </tr>
                {isOpen && res && (
                  <tr className="border-b border-border"><td colSpan={16} className="px-3 py-2 bg-card/30">
                    <RowDetail v={v} asOf={res.asOf} days={res.horizonDays} adjusted={res.peers || res.calendarOnly} bars={bars.get(v.ticker) ?? []} onClose={() => setOpen(null)} />
                  </td></tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {!busy && !loadProg && res && shown.length === 0 && <div className="text-center py-6 text-muted-foreground">No names match the filters.</div>}
      {!busy && !loadProg && !input && <div className="text-center py-6 text-muted-foreground" data-testid="srk-empty">Need at least 2 names with ≥ 300 daily closes in scope.</div>}

      {/* Validate */}
      <div className="border-t border-border px-3 py-2 space-y-1.5" data-testid="srk-validate">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-semibold">Validate</span>
          <span className="text-muted-foreground text-[11px]">walk the score forward: month-end rebalances, forward 1M / 3M returns, IC (Spearman) with Newey-West t, top-minus-bottom fifth</span>
          <Hinted id="srk-val-years"><label className="flex items-center gap-1 text-[11px] text-muted-foreground">years
            <Input type="number" min={2} max={20} value={cfg.valYears} onChange={(e) => setCfg({ valYears: Math.max(2, Math.min(20, Math.round(+e.target.value || 8))) })} className="h-6 w-12 text-[11px]" data-testid="srk-val-years" /></label></Hinted>
          <Hinted id="srk-val-within"><label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={cfg.valWithin} disabled={cfg.peerLevel === "scope"} onChange={(e) => setCfg({ valWithin: e.target.checked })} data-testid="srk-val-within" /> within peer groups</label></Hinted>
          <Hinted id="srk-val-mined"><label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={cfg.valMined} onChange={(e) => setCfg({ valMined: e.target.checked })} data-testid="srk-val-mined" /> + mined windows (in vs out of sample, slower)</label></Hinted>
          {valStage
            ? <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={cancelValidate} data-testid="srk-val-cancel"><Square className="w-3 h-3 mr-1" />Cancel ({valStage}…)</Button>
            : <Hinted id="srk-val-run"><Button size="sm" className="h-6 px-2 text-[11px]" disabled={!input} onClick={runValidate} data-testid="srk-val-run"><Play className="w-3 h-3 mr-1" />Run</Button></Hinted>}
        </div>
        {valErr && <div className="text-rose-400 text-[11px]">{valErr}</div>}
        {val && <ValidateCard val={val} />}
      </div>
    </div>
  );
}

function RowDetail({ v, asOf, days, adjusted, bars, onClose }: { v: { ticker: string; name: string; r: SRRow; chosen: SRRow["raw"] }; asOf: string; days: number; adjusted: boolean; bars: SRBar[]; onClose: () => void }) {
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
          <div key={i} className="flex flex-col items-center justify-end h-full" title={`${years[i]}: ${r.toFixed(2)}%`}>
            <div style={{ height: `${(Math.abs(r) / mx) * 60}px` }} className={`w-3 ${r >= 0 ? "bg-emerald-500/70" : "bg-rose-500/70"}`} />
            <span className="text-[8px] text-muted-foreground">{String(years[i]).slice(2)}</span>
          </div>
        ))}
      </div>
      {bars.length > 300 && (
        <SeasonalPathPanel ticker={v.ticker} name={v.name} window={w} direction={v.r.raw.mean >= 0 ? "bullish" : "bearish"}
          load={async () => { const { years: ys, asOf: ao, returnFor } = barsReturnFor(bars); return seasonalWindowPaths(ys, returnFor, startMMDD, days, ao); }}
          onClose={onClose} />
      )}
    </div>
  );
}

function ValidateCard({ val }: { val: SRValidateResult }) {
  const lines: Array<{ key: string; label: string; r?: RankValidateResult; note: string }> = [
    { key: "real", label: "Seasonal score", r: val.real, note: "the ranking above, rebuilt at each month-end from prior years only" },
    { key: "placebo", label: "Calendar placebo", r: val.placebo, note: "same returns, each year's calendar rotated at random — any 'edge' here is noise" },
    { key: "rw", label: "Random walks", r: val.randomWalk, note: "the whole pipeline on simulated prices with each name's volatility" },
    { key: "mined-oos", label: "Mined windows · out of sample", r: val.minedOOS, note: "Seasonal Patterns' best windows found on prior years only" },
    { key: "mined-is", label: "Mined windows · in sample", r: val.minedIS, note: "the same scan seeing every year — the look-ahead the tables imply" },
  ];
  const hs = val.real.summaries;
  const realT = hs[0]?.icT ?? null, placT = val.placebo?.summaries[0]?.icT ?? null;
  const verdict = realT === null ? "Not enough rebalance dates to judge." :
    Math.abs(realT) >= 2 && (placT === null || Math.abs(placT) < 2) ? `The seasonal score ranks this scope at ${hs[0].label} (IC t ${realT.toFixed(2)}) and the placebo doesn't — an edge worth using.`
      : Math.abs(realT) >= 2 ? `IC t ${realT.toFixed(2)}, but the placebo also clears 2 (t ${placT!.toFixed(2)}): the 'edge' is not specific to the calendar.`
      : `No usable edge: ${hs[0].label} IC t ${realT.toFixed(2)} (|t| < 2). Seasonality doesn't rank this scope on this test.`;
  return (
    <div className="space-y-1" data-testid="srk-val-result">
      <div className="text-[11px]" data-testid="srk-val-verdict"><b>{verdict}</b> <span className="text-muted-foreground">{val.names} names · {val.real.rows.length} rebalances · {(val.ms / 1000).toFixed(1)}s</span></div>
      <table className="text-[11px]" data-testid="srk-val-table">
        <thead className="text-muted-foreground"><tr><th className="text-left pr-3">Score</th>{hs.map((x) => <Fragment key={x.h}><th className="pr-2 text-right">IC {x.label}</th><th className="pr-2 text-right">t</th><th className="pr-2 text-right">IC&gt;0</th><th className="pr-3 text-right">Q1−Q5 {x.label}</th></Fragment>)}<th className="text-left">What it is</th></tr></thead>
        <tbody>
          {lines.filter((l) => l.r).map((l) => (
            <tr key={l.key} className="border-t border-border/40" data-testid={`srk-val-${l.key}`}>
              <td className="pr-3 py-0.5 font-medium whitespace-nowrap">{l.label}</td>
              {l.r!.summaries.map((s) => (
                <Fragment key={s.h}>
                  <td className="pr-2 text-right font-mono">{fmt(s.icMean, 3)}</td>
                  <td className={`pr-2 text-right font-mono ${s.icT !== null && Math.abs(s.icT) >= 2 ? "font-bold" : ""}`}>{fmt(s.icT)}</td>
                  <td className="pr-2 text-right font-mono">{s.icHit === null ? "—" : `${Math.round(s.icHit * 100)}%`}</td>
                  <td className="pr-3 text-right font-mono">{s.lsMean === null ? "—" : pct(s.lsMean * 100)}</td>
                </Fragment>
              ))}
              <td className="text-muted-foreground">{l.note}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="text-[10px] text-muted-foreground">3M horizons on monthly rebalances overlap, so their t uses Newey-West lags and still reads optimistic. Bold = |t| ≥ 2.</div>
    </div>
  );
}
