// Seasonal Patterns view (Event Lab › Performance) — the collapsible sections:
// Scan settings, and one Top Bullish / Top Bearish windows table each.
// The Upcoming Windows panel stays in PerfFamily but uses SectionHeader too.
//
// Data flow (PerfFamily): server pool (shared/seasonalScan, ranked by t-stat)
// → ticker column filters → per-side window filters → rank → show N
// (lib/seasonalWindows visibleSeasonalRows). These tables only re-ORDER what
// that pipeline made visible; they never change which windows are visible.
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { TableWindow, SpacerRow } from "@/components/TableWindow";
import type { SeasonalPaths } from "@shared/seasonalScan";
import { SeasonalPathPanel } from "./SeasonalPathPanel";
import { Sparkline } from "@/components/perf/Sparkline";
import { SparkCell } from "@/components/perf/SparkCell";
import { PathDialog } from "@/components/perf/PathDialog";
import { usePathSize } from "@/components/perf/pathSize";
import { useSeasonalSparksLive, type BarsByName } from "@/lib/perfPathsData";
import { ChevronDown, ChevronRight, Loader2, RotateCcw } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { navigateToTicker } from "@/lib/navigateToTicker";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { CourseBadge, CourseRest } from "@/components/CourseBadge";
import { LiveTally, tallyLive } from "@/components/LiveTally";
import { Hinted } from "@/components/Hinted";
import { swHeader, swHint, type SwConcept } from "@/lib/seasonalWindowColumns";
import { PRICE_VIEW, changeTone, fmtChange, heatSpan, swCtxOf, type MetricView } from "@/lib/metricView";
import { PeriodChartsButton } from "@/components/PeriodChartsButton";
import type { ColumnFilters } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import {
  seasonalStat,
  seasonalStrength,
  liveTrack,
  rowHoverClass,
  LIVE_TITLE,
  type SeasonalPatternRow,
  type SeasonalRankBy,
  type SeasonalSide,
  type SeasonalWindow,
} from "@/lib/seasonalWindows";
import {
  SEASONAL_GRIDS,
  SEASONAL_LIMITS,
  seasonalDurations,
  seasonalStarts,
  type SeasonalGrid,
} from "@shared/seasonalScan";

// ─── Section header ───────────────────────────────────────────────────────────

const TONES = {
  neutral: "text-foreground",
  blue: "text-blue-400",
  bull: "text-emerald-400",
  bear: "text-red-400",
} as const;

export function SectionHeader({
  title, tone = "neutral", collapsed, onToggle, badges, right, testId, subtitle,
}: {
  title: string;
  tone?: keyof typeof TONES;
  collapsed: boolean;
  onToggle: () => void;
  badges?: ReactNode;
  right?: ReactNode;
  subtitle?: ReactNode;
  testId: string;
}) {
  return (
    <div
      className="flex items-center gap-2 px-3 py-1.5 cursor-pointer select-none bg-card hover:bg-accent/20 transition-colors border-b border-border"
      onClick={onToggle}
      data-testid={testId}
      aria-expanded={!collapsed}
      role="button"
    >
      {collapsed ? <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" /> : <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />}
      <span className={`text-xs font-semibold ${TONES[tone]}`}>{title}</span>
      {badges}
      {subtitle && <span className="text-[10px] text-muted-foreground truncate">{subtitle}</span>}
      <span className="ml-auto flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
        {right}
      </span>
    </div>
  );
}

export function Badge({ children, tone = "neutral", title }: { children: ReactNode; tone?: "neutral" | "amber" | "blue" | "bull" | "bear"; title?: string }) {
  const cls = {
    neutral: "bg-muted text-muted-foreground",
    amber: "bg-amber-500/20 text-amber-800 dark:text-amber-400",
    blue: "bg-blue-500/20 text-blue-400",
    bull: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-400",
    bear: "bg-red-500/15 text-red-400",
  }[tone];
  return <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium whitespace-nowrap ${cls}`} title={title}>{children}</span>;
}

// ─── Small inputs ─────────────────────────────────────────────────────────────

/** Number box that commits on blur / Enter (each change refetches the scan). */
function NumField({ value, onCommit, min, max, testId, title, width = "w-14", step = 1 }: {
  value: number; onCommit: (v: number) => void; min: number; max: number; testId: string; title?: string; width?: string;
  /** 1 = integers; 0.1 / 0.5 = that many decimals. */
  step?: number;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = Math.round(Number(draft) / step) * step;
    if (!Number.isFinite(n) || draft.trim() === "") { setDraft(String(value)); return; }
    const c = Number(Math.min(max, Math.max(min, n)).toFixed(step < 1 ? 2 : 0));
    setDraft(String(c));
    if (c !== value) onCommit(c);
  };
  return (
    <Input
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
      className={`h-6 ${width} text-[11px] text-center`}
      data-testid={testId}
      title={title}
    />
  );
}

function Seg<T extends string | number>({ value, options, onChange, testIdPrefix }: {
  value: T; options: { key: T; label: string; title?: string }[]; onChange: (v: T) => void; testIdPrefix: string;
}) {
  return (
    <div className="flex items-center bg-muted rounded p-0.5">
      {options.map((o) => (
        <button
          key={String(o.key)}
          title={o.title}
          className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${value === o.key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
          onClick={() => onChange(o.key)}
          data-testid={`${testIdPrefix}-${o.key}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const Field = ({ label, children, title }: { label: string; children: ReactNode; title?: string }) => (
  <div className="flex items-center gap-1.5" title={title}>
    <span className="text-[11px] text-muted-foreground whitespace-nowrap">{label}</span>
    {children}
  </div>
);

// ─── Scan settings ────────────────────────────────────────────────────────────

export interface SeasonalSettings {
  grid: SeasonalGrid;
  minDays: number;
  maxDays: number;
  steps: number;
  minYears: number;
  distinct: boolean;
  showN: number;
  rankBy: SeasonalRankBy;
  /** Hide windows with |t-stat| below this; 0 = show all. */
  minAbsT: number;
}

export const SEASONAL_SETTINGS_DEFAULTS: SeasonalSettings = {
  grid: "semimonth", minDays: 30, maxDays: 180, steps: 3, minYears: 5, distinct: true, showN: 5, rankBy: "t", minAbsT: 2,
};

export const RANK_OPTIONS: { key: SeasonalRankBy; label: string; title: string }[] = [
  { key: "t", label: "t-stat", title: "Rank by t-stat: average return ÷ its standard error — size AND consistency" },
  { key: "avg", label: "Avg", title: "Rank by average return over the window" },
  { key: "med", label: "Med", title: "Rank by median return (less swayed by one big year)" },
  { key: "win", label: "% yrs right way", title: "Rank by % yrs right way: bullish = % of years up, bearish = % of years down" },
];

export function ScanSettingsSection({ s, set, pool, busy, collapsed, onToggle, monthlyBars }: {
  /** Monthly bars: the scan runs month-start windows of whole months instead (PerfFamily). */
  monthlyBars?: boolean;
  s: SeasonalSettings;
  set: (patch: Partial<SeasonalSettings>) => void;
  /** Windows the server keeps per side, before filters. */
  pool: number;
  /** A rescan is running (the tables still show the previous one). */
  busy?: boolean;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const L = SEASONAL_LIMITS;
  const starts = seasonalStarts(s.grid).length;
  const durations = seasonalDurations(s.minDays, s.maxDays, s.steps);
  const total = starts * durations.length;
  const gridLabel = SEASONAL_GRIDS.find((g) => g.key === s.grid)?.label ?? s.grid;
  const summary = monthlyBars ? `Monthly bars: windows start on the 1st and run whole months (${Math.max(1, Math.round(s.minDays / 30.4))}–${Math.max(Math.max(1, Math.round(s.minDays / 30.4)), Math.round(s.maxDays / 30.4))} months) · ≥${s.minYears} yrs` : `${gridLabel} starts × ${durations.length} length${durations.length === 1 ? "" : "s"} (${s.minDays}–${s.maxDays}d) = ${total.toLocaleString()} windows/name · ≥${s.minYears} yrs${s.distinct ? " · distinct" : ""}${s.minAbsT > 0 ? ` · |t| ≥ ${s.minAbsT}` : ""} · top ${s.showN} by ${RANK_OPTIONS.find((r) => r.key === s.rankBy)?.label}`;
  const isDefault = (Object.keys(SEASONAL_SETTINGS_DEFAULTS) as (keyof SeasonalSettings)[]).every((k) => s[k] === SEASONAL_SETTINGS_DEFAULTS[k]);
  return (
    <div data-testid="seasonal-settings">
      <SectionHeader
        title="Scan settings"
        collapsed={collapsed}
        onToggle={onToggle}
        testId="seasonal-settings-header"
        subtitle={summary}
        badges={busy ? (
          <span className="flex items-center gap-1 text-[10px] text-blue-400" data-testid="seasonal-rescanning">
            <Loader2 className="w-3 h-3 animate-spin" /> Rescanning…
          </span>
        ) : undefined}
        right={!isDefault && (
          <button
            className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground"
            onClick={() => set(SEASONAL_SETTINGS_DEFAULTS)}
            title="Back to the default scan"
            data-testid="seasonal-settings-reset"
          >
            <RotateCcw className="w-3 h-3" /> Reset
          </button>
        )}
      />
      {!collapsed && (
        <div className="px-3 py-2 border-b border-border bg-card/40 flex flex-col gap-2">
          <div className="flex items-center gap-x-4 gap-y-2 flex-wrap">
            <Field label="Start dates" title="Which calendar days a candidate window may start on. Finer grids find patterns that don't line up with the 1st / 15th.">
              <Seg value={s.grid} options={SEASONAL_GRIDS} onChange={(grid) => set({ grid })} testIdPrefix="seasonal-grid" />
            </Field>
            <Field label="Length" title="Window lengths in calendar days: Steps values evenly spaced from the first box to the second.">
              <NumField value={s.minDays} min={L.minDays} max={L.maxDays} onCommit={(v) => set(v > s.maxDays ? { minDays: s.maxDays, maxDays: v } : { minDays: v })} testId="seasonal-min-days" title="Shortest window (calendar days)" />
              <span className="text-[11px] text-muted-foreground">to</span>
              <NumField value={s.maxDays} min={L.minDays} max={L.maxDays} onCommit={(v) => set(v < s.minDays ? { minDays: v, maxDays: s.minDays } : { maxDays: v })} testId="seasonal-max-days" title="Longest window (calendar days)" />
              <span className="text-[11px] text-muted-foreground">days in</span>
              <NumField value={s.steps} min={1} max={L.maxSteps} onCommit={(steps) => set({ steps })} testId="seasonal-steps" width="w-12" title={`Number of window lengths tested (1–${L.maxSteps})`} />
              <span className="text-[11px] text-muted-foreground">steps</span>
            </Field>
            <Field label="Min years" title="A window needs at least this many years of returns to be scored (and N never falls below it).">
              <NumField value={s.minYears} min={L.minYears} max={L.maxYears} onCommit={(minYears) => set({ minYears })} testId="seasonal-min-years" width="w-12" />
            </Field>
            <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer" title="Drop a window that overlaps a stronger one on the same side by more than half its length — so the top list isn't five copies of the same stretch.">
              <input type="checkbox" checked={s.distinct} onChange={(e) => set({ distinct: e.target.checked })} data-testid="seasonal-distinct" />
              Distinct windows
            </label>
          </div>
          <div className="flex items-center gap-x-4 gap-y-2 flex-wrap">
            <Field label="Show" title={`Windows shown per name and side, after the column filters (the server keeps the ${pool} strongest by t-stat per side to filter from).`}>
              <NumField value={s.showN} min={1} max={pool} onCommit={(showN) => set({ showN })} testId="seasonal-show-n" width="w-12" />
              <span className="text-[11px] text-muted-foreground">per name, ranked by</span>
              <Seg value={s.rankBy} options={RANK_OPTIONS} onChange={(rankBy) => set({ rankBy })} testIdPrefix="seasonal-rank" />
            </Field>
            <Field
              label="Min |t|"
              title="Hide weak windows: |t-stat| below this is dropped from every table, the Upcoming panel, the CSV and new alerts. t = average ÷ its standard error; 2 is the usual bar, 2.5–3 when testing hundreds of windows. 0 shows everything."
            >
              <NumField value={s.minAbsT} min={0} max={10} step={0.1} onCommit={(minAbsT) => set({ minAbsT })} testId="seasonal-min-abs-t" width="w-14" />
            </Field>
            <span className="text-[10px] text-muted-foreground" data-testid="seasonal-candidate-summary">
              Testing {starts} start dates × {durations.length} length{durations.length === 1 ? "" : "s"} ({durations.join(", ")}d) = <span className="text-foreground font-medium">{total.toLocaleString()}</span> windows per name.
              {" "}{s.minAbsT > 0 ? `Windows with |t| < ${s.minAbsT} are hidden; ` : ""}filters on % yrs right way, Avg / Median window %, Years tested, t-stat, length and start month (funnels in each table) pick from the {pool} strongest per side.
            </span>
          </div>
          {total > 300 && (
            <div className="text-[10px] text-amber-400" data-testid="seasonal-multiple-testing-note">
              {total.toLocaleString()} windows per name: the more windows tested, the more look good by chance. Lean on N and t-stat (|t| ≥ 2.5–3), keep Distinct on, and check the pattern holds across lengths.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Windows table (one per side) ─────────────────────────────────────────────

type SortKey = "rank" | "ticker" | "name" | "yrs" | "window" | "days" | "avg" | "med" | "win" | "n" | "t" | "course" | "rest";

/** Signed change cell. `mv` (metric runs): the unit (bp …) and the colour orientation — a
 *  rise in a multiple (richening) is red; price keeps green = up and "%". */
function HeatCell({ value, mv = PRICE_VIEW }: { value: number | null | undefined; mv?: MetricView }) {
  if (value == null) return <span className="text-muted-foreground">-</span>;
  const span = heatSpan(mv.unit);
  const clamped = (Math.max(-span, Math.min(span, value)) / span) * (mv.upGreen ? 1 : -1);
  const intensity = Math.abs(clamped) * 0.25;
  const bg = clamped > 0 ? `rgba(34, 197, 94, ${intensity})` : clamped < 0 ? `rgba(239, 68, 68, ${intensity})` : "transparent";
  const colorClass = changeTone(value, mv.upGreen);
  return (
    <span className={`font-mono text-xs tabular-nums ${colorClass} px-1.5 py-0.5 rounded`} style={{ backgroundColor: bg }}>
      {fmtChange(value, mv.unit, 2)}
    </span>
  );
}

/** Win % is side-aware, so higher is better on both tables. */
function WinCell({ value }: { value: number }) {
  const cls = value >= 75 ? "text-emerald-400 font-semibold" : value >= 60 ? "text-emerald-300" : value < 50 ? "text-amber-400" : "text-foreground";
  return <span className={`font-mono text-xs tabular-nums ${cls}`}>{value.toFixed(0)}%</span>;
}


/** Chartable symbol for a composite row (Charts' own form): pairs "A/B",
 *  baskets `BASKET:<id>` (rows carry the basket NAME — mapped back via
 *  `basketIdByName`). null for plain names and unmapped baskets. */
export function compositeChartSymbol(
  row: { ticker: string; isBasket?: boolean; isPair?: boolean },
  basketIdByName?: ReadonlyMap<string, string>,
): { sym: string; label?: string } | null {
  if (row.isBasket) {
    const id = basketIdByName?.get(row.ticker);
    return id ? { sym: `BASKET:${id}`, label: row.ticker } : null;
  }
  if (row.isPair || row.ticker.includes("/")) return { sym: row.ticker.toUpperCase() };
  return null;
}

export function WindowsSection({
  side, rows, pool, tickerPool, cfTicker, cfWin, rankBy, showN, poolSize, minAbsT = 0, loadPaths, basketIdByName, showPaths = false, barsByName, mv = PRICE_VIEW, updating = false,
}: {
  /** Rows still rebuilding (scan / baskets / pairs): the live tally shows "updating…". */
  updating?: boolean;
  /** The page's metric + change mode (docs/metric-expansion-plan.md M1): units, direction words
   *  and colours. "bull" stays the side where the metric RISES on average. Default price. */
  mv?: MetricView;
  /** Path sparkline column (docs/perf-path-charts-plan.md): each window's average path. */
  showPaths?: boolean;
  /** Composite bars (baskets / pairs) for their sparklines. */
  barsByName?: BarsByName;
  /** Basket name → id, so basket rows can open as `BASKET:<id>` on Charts. */
  basketIdByName?: ReadonlyMap<string, string>;
  /** In-window path loader (PerfFamily loadSeasonalPaths: composites from bars, names from the server). */
  loadPaths: (row: SeasonalPatternRow, w: SeasonalWindow) => Promise<SeasonalPaths>;
  /** Min |t-stat| (0 = off) — only for the "hidden" badge / empty message;
   *  the cut itself happens in visibleSeasonalRows. */
  minAbsT?: number;
  side: SeasonalSide;
  /** Ticker-filtered rows, each side cut to its visible windows. */
  rows: SeasonalPatternRow[];
  /** Every pooled window on this side (before window filters) — funnel facets. */
  pool: SeasonalWindow[];
  /** Rows before ticker filters — funnel facets for Ticker / Name / Yrs. */
  tickerPool: any[];
  cfTicker: ColumnFilters<any>;
  cfWin: ColumnFilters<SeasonalWindow>;
  rankBy: SeasonalRankBy;
  showN: number;
  poolSize: number;
}) {
  const bull = side === "bull";
  const sideKey = bull ? "bullish" : "bearish";
  const [collapsed, setCollapsed] = useState(false);
  const [layout, setLayout] = useState<"ticker" | "flat">("ticker");
  const [sortKey, setSortKey] = useState<SortKey>("rank");
  const [sortAsc, setSortAsc] = useState(false);

  const serialize = useCallback(() => ({ collapsed, layout, sortKey, sortAsc }), [collapsed, layout, sortKey, sortAsc]);
  const restore = useCallback((s: any) => {
    if (!s) return;
    if (typeof s.collapsed === "boolean") setCollapsed(s.collapsed);
    if (s.layout === "ticker" || s.layout === "flat") setLayout(s.layout);
    if (typeof s.sortKey === "string") setSortKey(s.sortKey as SortKey);
    if (typeof s.sortAsc === "boolean") setSortAsc(s.sortAsc);
  }, []);
  useWorkspaceTab(`event-lab:perf:seasonal-${side}`, serialize, restore);

  const withWindows = useMemo(() => rows.filter((r) => r[sideKey].length > 0), [rows, sideKey]);
  const windowCount = useMemo(() => withWindows.reduce((s, r) => s + r[sideKey].length, 0), [withWindows, sideKey]);
  const weakHidden = useMemo(() => (minAbsT > 0 ? pool.filter((w) => Math.abs(w.tStat) < minAbsT).length : 0), [pool, minAbsT]);

  // Numbers: bullish strongest = biggest; bearish avg / med / t strongest = most
  // negative. Text ascending.
  const defaultAsc = (k: SortKey) =>
    k === "ticker" || k === "name" || k === "window" ? true : !bull && (k === "avg" || k === "med" || k === "t");
  const onSort = (k: SortKey) => {
    if (sortKey === k) setSortAsc(!sortAsc);
    else { setSortKey(k); setSortAsc(defaultAsc(k)); }
  };

  const cmp = (av: unknown, bv: unknown, asc: boolean) => {
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    const c = typeof av === "string" ? av.localeCompare(bv as string) : (av as number) - (bv as number);
    return asc ? c : -c;
  };
  const isStat = (k: SortKey) => k !== "rank" && k !== "ticker" && k !== "name" && k !== "yrs";
  const strength = (w: SeasonalWindow) => seasonalStrength(w, side, rankBy);

  // By-ticker layout: windows inside a name follow a stat sort; names follow
  // their first window (or the name-level column).
  const tickerGroups = useMemo(() => {
    const groups = withWindows.map((r) => {
      const ws = isStat(sortKey) ? r[sideKey].slice().sort((a, b) => cmp(seasonalStat(a, sortKey), seasonalStat(b, sortKey), sortAsc)) : r[sideKey];
      return { row: r, ws };
    });
    return groups.sort((a, b) => {
      switch (sortKey) {
        case "rank": return strength(b.ws[0]) - strength(a.ws[0]);
        case "ticker": return cmp(a.row.ticker, b.row.ticker, sortAsc);
        case "name": return cmp(a.row.name ?? "", b.row.name ?? "", sortAsc);
        case "yrs": return cmp(a.row.yearsOfData, b.row.yearsOfData, sortAsc);
        default: return cmp(seasonalStat(a.ws[0], sortKey), seasonalStat(b.ws[0], sortKey), sortAsc);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [withWindows, sideKey, sortKey, sortAsc, rankBy, side]);

  const flatItems = useMemo(() => {
    if (layout !== "flat") return [];
    const items = withWindows.flatMap((row) => row[sideKey].map((w) => ({ row, w })));
    return items.sort((a, b) => {
      switch (sortKey) {
        case "rank": return strength(b.w) - strength(a.w);
        case "ticker": return cmp(a.row.ticker, b.row.ticker, sortAsc);
        case "name": return cmp(a.row.name ?? "", b.row.name ?? "", sortAsc);
        case "yrs": return cmp(a.row.yearsOfData, b.row.yearsOfData, sortAsc);
        default: return cmp(seasonalStat(a.w, sortKey), seasonalStat(b.w, sortKey), sortAsc);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, withWindows, sideKey, sortKey, sortAsc, rankBy, side]);

  // Window-stat headers + hovers come from lib/seasonalWindowColumns (pass the concept).
  const swCtx = { side: bull ? "bull" : "bear", ...swCtxOf(mv) } as const;
  // Side colour: green on the favourable side (a rising multiple is richening → red).
  const sideGreen = bull === mv.upGreen;
  const sideCls = sideGreen ? "text-emerald-400" : "text-red-400";
  const sideWord = bull ? mv.words.up : mv.words.down;
  /** Live change text: price keeps its "+0.0%" (≥ 0 gets a sign); metrics use their unit. */
  const liveChg = (v: number, d: number) => (mv.isPrice ? `${v >= 0 ? "+" : ""}${v.toFixed(d)}%` : fmtChange(v, mv.unit, d));
  const th = (k: SortKey, label: string, align: "left" | "right", filter: ReactNode, title?: string, concept?: SwConcept) => (
    <th
      key={k}
      className={`px-1.5 py-1 text-[10px] font-medium text-muted-foreground cursor-pointer select-none hover:text-foreground whitespace-nowrap text-${align}`}
      onClick={() => onSort(k)}
      title={concept ? undefined : title ?? `Sort by ${label}`}
      data-testid={`seasonal-${side}-sort-${k}`}
    >
      <span className={`inline-flex items-center gap-1 ${align === "right" ? "flex-row-reverse" : ""}`}>
        {concept
          ? <span><Hinted id={`seasonal-col-${k}`} hint={swHint(concept, swCtx)} span><span className="whitespace-normal">{label}</span></Hinted>{sortKey === k ? (sortAsc ? " ▲" : " ▼") : ""}</span>
          : <span>{label}{sortKey === k ? (sortAsc ? " ▲" : " ▼") : ""}</span>}
        {filter}
      </span>
    </th>
  );
  const tf = (k: string) => <ColumnFilterButton cf={cfTicker} columnKey={k} rows={tickerPool} />;
  const wf = (k: string) => <ColumnFilterButton cf={cfWin} columnKey={k} rows={pool} />;

  // Every rendered window, in render order (no cap: docs/eventlab-path-sparklines-plan.md S1);
  // the pop-up steps through the same list.
  const renderedWindows = useMemo(
    () => (layout === "ticker" ? tickerGroups.flatMap(({ row, ws }) => ws.map((w) => ({ row, w }))) : flatItems),
    [layout, tickerGroups, flatItems],
  );
  const sparkItems = useMemo(
    () => (showPaths ? renderedWindows.map(({ row, w }) => ({ key: `${row.ticker}|${w.startMMDD}|${w.calendarDays}`, row: row as any, startMMDD: w.startMMDD, days: w.calendarDays ?? 30 })) : []),
    [showPaths, renderedWindows],
  );
  const sparks = useSeasonalSparksLive(sparkItems, barsByName, showPaths, mv.metric, mv.isPrice ? undefined : { mode: mv.mode, scale: mv.spec.scale }, mv.bar);
  const winFmt = (v: number) => (mv.isPrice ? `${v >= 0 ? "+" : ""}${v.toFixed(1)}%` : fmtChange(v, mv.unit, 1));
  const [dlgKey, setDlgKey] = useState<string | null>(null);
  const keyOf = (row: SeasonalPatternRow, w: SeasonalWindow) => `${row.ticker}|${w.startMMDD}|${w.calendarDays}`;
  const dlgIdx = dlgKey ? renderedWindows.findIndex(({ row, w }) => keyOf(row, w) === dlgKey) : -1;
  const stepDlg = useCallback((dir: -1 | 1) => setDlgKey((cur) => {
    const i = cur ? renderedWindows.findIndex(({ row, w }) => keyOf(row, w) === cur) : -1;
    const nx = i >= 0 ? renderedWindows[i + dir] : undefined;
    return nx ? keyOf(nx.row, nx.w) : cur;
  }), [renderedWindows]); // eslint-disable-line react-hooks/exhaustive-deps
  const sparkCell = (row: SeasonalPatternRow, w: SeasonalWindow) => {
    if (!showPaths) return null;
    const days = w.calendarDays ?? 30;
    return (
      <td className="px-1 py-1">
        <SparkCell
          id={keyOf(row, w)}
          q={sparks}
          testId={`seasonal-${side}-spark-${row.ticker}`}
          none="No finished years for this window"
          render={(v) => (
            <Sparkline values={v.mean} overlay={v.live} invert={!bull} fmt={winFmt} labelAt={(i) => `day ${Math.round((i / (v.mean.length - 1)) * days)}`}
              testId={`seasonal-${side}-spark-${row.ticker}`} onClick={() => setDlgKey(keyOf(row, w))}
              title={`${row.ticker} · ${w.startLabel} → ${w.endLabel} (${days} days, ${bull ? "bullish" : "bearish"})`} />
          )}
        />
      </td>
    );
  };

  const liveCounts = useMemo(() => tallyLive(withWindows.flatMap((r) => r[sideKey].map((w) => liveTrack(w, bull)))), [withWindows, sideKey, bull]);
  const liveRow = (w: SeasonalWindow, isOpen: boolean, base = "") => rowHoverClass(liveTrack(w, bull), { hover: "hover:bg-accent/30", open: "bg-accent/40", base }, isOpen);
  const liveTitle = (w: SeasonalWindow) => { const t = liveTrack(w, bull); return t ? LIVE_TITLE[t] : null; };
  const symOf = (row: SeasonalPatternRow) => {
    const plain = !row.ticker.includes("/") && !(row as any).isBasket && !(row as any).isPair;
    return plain || (row as any).isPair || row.ticker.includes("/") ? row.ticker : compositeChartSymbol(row as any, basketIdByName)?.sym ?? null;
  };
  const windowCells = (w: SeasonalWindow, isOpen = false, row?: SeasonalPatternRow) => (
    <>
      <td className="px-1.5 py-1 text-xs whitespace-nowrap">
        <span className="text-muted-foreground mr-1 text-[9px]">{isOpen ? "▾" : "▸"}</span>
        <span className={`${sideCls} font-medium`}>{w.startLabel}</span>
        <span className="text-muted-foreground mx-0.5">→</span>
        <span className={`${sideCls} font-medium`}>{w.endLabel}</span>
        {w.current && (
          <span
            className="ml-1.5 inline-flex items-center gap-0.5 text-[10px] text-amber-400"
            title={w.current.ret == null
              ? `Live: started ${w.current.start}, no close after the start yet`
              : `Live now: ${liveChg(w.current.ret, 2)} from ${w.current.start} to the ${w.current.asOf} close (${w.current.daysIn} of ${w.calendarDays} days)`}
            data-testid="seasonal-live-chip"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
            {w.current.ret == null ? "live" : liveChg(w.current.ret, 1)}
            {liveTrack(w, bull) === "against" && <span className="ml-0.5 px-1 rounded bg-yellow-400/25 text-yellow-900 dark:text-yellow-300 font-semibold" data-testid="seasonal-live-against">against</span>}
            {liveTrack(w, bull) === "with" && <span className="ml-0.5 text-emerald-400">✓</span>}
          </span>
        )}
        {row && <PeriodChartsButton symbol={symOf(row)} label={`${row.ticker} · ${w.startLabel} → ${w.endLabel} (${bull ? "bullish" : "bearish"})`} source="Event Lab · Seasonal Patterns" bullish={bull} load={() => loadPaths(row, w)} className="ml-1.5" testId={`seasonal-period-${side}-${row.ticker}`} />}
      </td>
      {row && sparkCell(row, w)}
      <td className="px-1.5 py-1 text-right font-mono text-xs tabular-nums text-muted-foreground">{w.calendarDays ?? "—"}</td>
      <td className="px-1.5 py-1 text-right"><HeatCell value={w.avgReturn} mv={mv} /></td>
      <td className="px-1.5 py-1 text-right"><HeatCell value={w.medianReturn} mv={mv} /></td>
      <td className="px-1.5 py-1 text-right"><WinCell value={w.winRate} /></td>
      <td className="px-1.5 py-1 text-right font-mono text-xs tabular-nums text-muted-foreground">{w.years}</td>
      <td className={`px-1.5 py-1 text-right font-mono text-xs tabular-nums ${Math.abs(w.tStat) >= 3 ? "text-foreground font-semibold" : "text-muted-foreground"}`}>{w.tStat.toFixed(2)}</td>
      <td className="px-1.5 py-1 text-right text-xs whitespace-nowrap" data-testid={row ? `seasonal-${side}-course-${row.ticker}` : undefined}>
        {w.course ? <CourseBadge course={w.course} bull={bull} compact testId="seasonal-live-course" unit={mv.unit} /> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}
      </td>
      <td className="px-1.5 py-1 text-right text-xs" data-testid={row ? `seasonal-${side}-rest-${row.ticker}` : undefined}>
        {w.course ? <CourseRest course={w.course} bull={bull} unit={mv.unit} /> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}
      </td>
    </>
  );
  // In-window path panel: one open window per table.
  const [openPath, setOpenPath] = useState<string | null>(null);
  useExpandedSync(`seasonal-path:${side}`, openPath, setOpenPath);
  const pathKey = (row: SeasonalPatternRow, w: SeasonalWindow) => `${row.ticker}|${w.startMMDD}|${w.calendarDays}`;
  const togglePath = (row: SeasonalPatternRow, w: SeasonalWindow) => setOpenPath((k) => (k === pathKey(row, w) ? null : pathKey(row, w)));
  const windowPanel = (row: SeasonalPatternRow, w: SeasonalWindow, variant: "inline" | "dialog") => {
    const plain = !row.ticker.includes("/") && !(row as any).isBasket && !(row as any).isPair;
    return (
      <SeasonalPathPanel
        ticker={row.ticker}
        name={row.name}
        window={w}
        direction={bull ? "bullish" : "bearish"}
        unit={mv.unit}
        bar={mv.bar} metricKey={mv.isPrice ? "" : `${mv.metric}|${mv.mode}`}
        load={() => loadPaths(row, w)}
        chartSymbol={symOf(row)}
        onOpenCharts={plain ? () => navigateToTicker(row.ticker) : undefined}
        onClose={() => (variant === "dialog" ? setDlgKey(null) : setOpenPath(null))}
        variant={variant}
        onExpand={variant === "inline" ? () => { setOpenPath(null); setDlgKey(keyOf(row, w)); } : undefined}
      />
    );
  };
  const pathRow = (row: SeasonalPatternRow, w: SeasonalWindow) => (
    <tr className="border-b border-border/40" data-wpanel="">
      <td colSpan={13} className="p-0">
        {windowPanel(row, w, "inline")}
      </td>
    </tr>
  );

  // Plain names open Charts on click; composites (pairs / baskets) get the icon.
  const tickerCell = (row: SeasonalPatternRow, rowSpan?: number, idx?: number) => {
    const plain = !row.ticker.includes("/") && !(row as any).isBasket && !(row as any).isPair;
    const comp = plain ? null : compositeChartSymbol(row as any, basketIdByName);
    return (
      <td
        className={`px-2 py-1 font-mono font-semibold text-xs align-top whitespace-nowrap ${(row as any).isBasket ? "text-amber-300" : ""} ${plain ? "cursor-pointer hover:underline" : ""}`}
        rowSpan={rowSpan}
        onClick={(e) => { if (plain) { e.stopPropagation(); navigateToTicker(row.ticker); } }}
        title={plain ? `Open ${row.ticker} in Charts` : undefined}
      >
        {row.ticker}
        {comp && (
          <OpenInChartsButton
            ticker={comp.sym}
            label={comp.label}
            source="Event Lab · Seasonal"
            testId={`seasonal-${side}-open-charts-${row.ticker}${idx != null ? `-${idx}` : ""}`}
            className="ml-1.5"
          />
        )}
      </td>
    );
  };

  // Windowing: only the rows near the view are on the page. Every row used to be (3,936 with a
  // big pair set: ~490k layout objects, a ~2 s pause on switching here). Items = name groups
  // (ticker layout: rows share rowSpan cells) or single rows (flat); heights from a measured
  // row, plus the open path panel.
  const tbodyRef = useRef<HTMLTableSectionElement | null>(null);
  const [rowH, setRowH] = useState(31);
  const [panelH, setPanelH] = useState(430);
  // Re-measured only when a row's height can change, one frame after the commit: reading geometry
  // inside the commit forced the whole freshly-mounted view to lay out synchronously.
  const pathSizeH = usePathSize().h;
  const hasRows = tickerGroups.length > 0 || flatItems.length > 0;
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const tb = tbodyRef.current;
      if (!tb) return;
      const tr = tb.querySelector("tr[data-wrow]") as HTMLElement | null;
      if (tr) { const h = Math.round(tr.getBoundingClientRect().height); if (h > 10 && Math.abs(h - rowH) > 1) setRowH(h); }
      const pr = tb.querySelector("tr[data-wpanel]") as HTMLElement | null;
      if (pr) { const h = Math.round(pr.getBoundingClientRect().height); if (h > 50 && Math.abs(h - panelH) > 4) setPanelH(h); }
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasRows, layout, showPaths, pathSizeH, openPath, collapsed]);
  const winHeights = useMemo(
    () => (layout === "ticker"
      ? tickerGroups.map(({ row, ws }) => ws.length * rowH + (ws.some((w) => openPath === pathKey(row, w)) ? panelH : 0))
      : flatItems.map(({ row, w }) => rowH + (openPath === pathKey(row, w) ? panelH : 0))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layout, tickerGroups, flatItems, rowH, panelH, openPath],
  );
  const winRows = layout === "ticker" ? tickerGroups.reduce((n, g) => n + g.ws.length, 0) : flatItems.length;

  return (
    <div data-testid={`seasonal-${side}-section`}>
      <SectionHeader
        title={`Top ${sideWord} Windows`}
        tone={sideGreen ? "bull" : "bear"}
        collapsed={collapsed}
        onToggle={() => setCollapsed((c) => !c)}
        testId={`seasonal-${side}-header`}
        badges={
          <>
            <Badge tone={sideGreen ? "bull" : "bear"}>{withWindows.length} names</Badge>
            <Badge>{windowCount} windows</Badge>
            <LiveTally counts={liveCounts} testId={`seasonal-${side}-live-tally`} updating={updating} />
            {cfWin.active.length > 0 && <Badge tone="amber">{cfWin.active.length} filter{cfWin.active.length === 1 ? "" : "s"}</Badge>}
            {weakHidden > 0 && (
              <span data-testid={`seasonal-${side}-weak-hidden`}>
                <Badge title={`${weakHidden} pooled windows have |t-stat| below ${minAbsT} and are hidden (Scan settings › Min |t|; 0 shows them)`}>{weakHidden} weak hidden · |t| &lt; {minAbsT}</Badge>
              </span>
            )}
          </>
        }
        subtitle={mv.isPrice
          ? (bull ? "average return > 0 · % yrs right way = years up" : "average return < 0 · % yrs right way = years down")
          : (bull ? `${mv.metric} rises on average · % yrs right way = years it rose` : `${mv.metric} falls on average · % yrs right way = years it fell`)}
        right={
          <Seg
            value={layout}
            options={[
              { key: "ticker", label: "By name", title: `Up to ${showN} windows under each name` },
              { key: "flat", label: "All windows", title: "One row per window across every name — sort to find the best windows anywhere" },
            ]}
            onChange={setLayout}
            testIdPrefix={`seasonal-${side}-layout`}
          />
        }
      />
      {!collapsed && (
        <>
          <ColumnFilterBar cf={cfWin} shown={windowCount} total={pool.length} className="px-3 py-1 border-b border-border bg-card/30" />
          <TableWindow count={winHeights.length} heights={winHeights} threshold={winRows > 150 ? 0 : Number.POSITIVE_INFINITY} testId={`seasonal-${side}-window`}>{(win) => (
          <table className="w-full text-xs" data-testid={`seasonal-${side}-table`}>
            <thead className="sticky top-0 bg-card border-b border-border z-20 [&_th]:bg-card">
              <tr>
                {th("ticker", "Ticker", "left", tf("ticker"))}
                {th("name", "Name", "left", tf("name"))}
                {th("yrs", swHeader("yrs"), "right", tf("yearsOfData"), undefined, "yrs")}
                {th("window", swHeader("window"), "left", wf("window"), undefined, "window")}
                {showPaths && <th className="px-1 py-1 text-[10px] font-medium text-muted-foreground text-left" title="Average path through the window across finished years; its end = Avg. Click the row for the full chart." data-testid={`seasonal-${side}-path-col`}>Path</th>}
                {th("days", swHeader("days", swCtx), "right", wf("days"), undefined, "days")}
                {th("avg", swHeader("avg", swCtx), "right", wf("avg"), undefined, "avg")}
                {th("med", swHeader("med", swCtx), "right", wf("med"), undefined, "med")}
                {th("win", swHeader("win", swCtx), "right", wf("win"), undefined, "win")}
                {th("n", swHeader("n", swCtx), "right", wf("n"), undefined, "n")}
                {th("t", swHeader("t", swCtx), "right", wf("t"), undefined, "t")}
                {th("course", swHeader("course", swCtx), "right", wf("course"), undefined, "course")}
                {th("rest", swHeader("rest", swCtx), "right", wf("rest"), undefined, "rest")}
              </tr>
            </thead>
            <tbody ref={tbodyRef}>
              <SpacerRow height={win.padTop} colSpan={13} />
              {layout === "ticker"
                ? tickerGroups.slice(win.start, win.end).map(({ row, ws }, k) => {
                    const gi = win.start + k;
                    // The open window's panel goes under the whole name group (the
                    // ticker / name / yrs cells span the group's rows).
                    const openW = ws.find((w) => openPath === pathKey(row, w));
                    return (
                      <Fragment key={row.ticker}>
                        {ws.map((w, i) => {
                          const isOpen = openPath === pathKey(row, w);
                          return (
                            <tr
                              key={`${row.ticker}-${w.startMMDD}-${w.calendarDays}`}
                              className={`border-b border-border/20 transition-colors cursor-pointer ${liveRow(w, isOpen, gi % 2 ? "bg-muted/10" : "")}`}
                              onClick={() => togglePath(row, w)}
                              title={liveTitle(w) ?? (isOpen ? "Hide the in-window path" : "Show how this window's move unfolds day by day")}
                              data-live={liveTrack(w, bull) ?? undefined}
                              aria-expanded={isOpen}
                              data-wrow=""
                              data-testid={i === 0 ? `seasonal-${side}-row-${row.ticker}` : `seasonal-${side}-row-${row.ticker}-${i}`}
                            >
                              {i === 0 && (
                                <>
                                  {tickerCell(row, ws.length)}
                                  <td className="px-2 py-1 text-xs text-muted-foreground truncate max-w-[180px] align-top" rowSpan={ws.length} title={row.name}>{row.name}</td>
                                  <td className="px-2 py-1 text-right font-mono text-xs text-muted-foreground align-top" rowSpan={ws.length}>{row.yearsOfData}</td>
                                </>
                              )}
                              {windowCells(w, isOpen, row)}
                            </tr>
                          );
                        })}
                        {openW && pathRow(row, openW)}
                      </Fragment>
                    );
                  })
                : flatItems.slice(win.start, win.end).map(({ row, w }, k) => {
                    const i = win.start + k;
                    const isOpen = openPath === pathKey(row, w);
                    return (
                      <Fragment key={`${row.ticker}-${w.startMMDD}-${w.calendarDays}-${i}`}>
                        <tr
                          className={`border-b border-border/20 transition-colors cursor-pointer ${liveRow(w, isOpen)}`}
                          onClick={() => togglePath(row, w)}
                          title={liveTitle(w) ?? (isOpen ? "Hide the in-window path" : "Show how this window's move unfolds day by day")}
                          data-live={liveTrack(w, bull) ?? undefined}
                          aria-expanded={isOpen}
                          data-wrow=""
                          data-testid={`seasonal-${side}-flat-${i}`}
                        >
                          {tickerCell(row, undefined, i)}
                          <td className="px-2 py-1 text-xs text-muted-foreground truncate max-w-[180px]" title={row.name}>{row.name}</td>
                          <td className="px-2 py-1 text-right font-mono text-xs text-muted-foreground">{row.yearsOfData}</td>
                          {windowCells(w, isOpen, row)}
                        </tr>
                        {isOpen && pathRow(row, w)}
                      </Fragment>
                    );
                  })}
              <SpacerRow height={win.padBottom} colSpan={13} />
              {withWindows.length === 0 && (
                <tr>
                  <td colSpan={12} className="text-center py-6 text-[11px] text-muted-foreground">
                    {pool.length === 0
                      ? `No ${sideWord.toLowerCase()} windows with at least the minimum years of data.`
                      : `No ${sideWord.toLowerCase()} window passes the filters${minAbsT > 0 ? ` and |t| ≥ ${minAbsT}` : ""} (searched the ${poolSize} strongest per name).`}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          )}</TableWindow>
        </>
      )}
      {dlgKey && dlgIdx >= 0 && (
        <PathDialog open onClose={() => setDlgKey(null)} index={dlgIdx} count={renderedWindows.length} onStep={stepDlg}
          title={`${renderedWindows[dlgIdx].row.ticker} · ${renderedWindows[dlgIdx].w.startLabel} → ${renderedWindows[dlgIdx].w.endLabel} (${bull ? "bullish" : "bearish"})`}>
          {windowPanel(renderedWindows[dlgIdx].row, renderedWindows[dlgIdx].w, "dialog")}
        </PathDialog>
      )}
    </div>
  );
}
