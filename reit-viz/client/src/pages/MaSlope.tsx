// MA Slope Inflections — where does the slope of a moving average turn, and
// does that turn predict forward returns?
//
// Two workflows over hourly/daily/weekly bars and all 12 MA types:
//  - Universe Scan: which tickers just had a slope inflection (fixed config or
//    a small per-ticker auto-sweep), with the historical edge of that config.
//  - Deep Dive: sweep MA types × periods on one ticker, rank configs by
//    baseline-relative edge (sample-size shrunk), inspect horizon stats, the
//    event-aligned average path, the distribution, and the event log.
//
// Math in lib/maSlope, data in lib/maSlopeData, kernels in lib/maSlopeSweep.

import { GlobalPickButton } from "@/components/GlobalTickerPicker";
import { usePersistedExpanded } from "@/lib/usePersistedExpanded";
import { useState, useEffect, useMemo, useRef, useCallback, Fragment } from "react";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import {
  ResponsiveContainer, LineChart, Line, BarChart, Bar,
  XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine,
} from "recharts";
import { Play, Loader2, LineChart as LineChartIcon, ChevronDown, ChevronRight, Flame, Search, Filter, ArrowRightLeft } from "lucide-react";
import { stashAlertApply, useAlertApply } from "@/lib/alerts";
import { MACROSS_EVAL_HANDOFF, MASLOPE_DEEP_HANDOFF, crossFreqOf, type MaCrossEvalHandoff, type MaSlopeDeepHandoff } from "@/lib/maHandoff";
import { useLocation } from "wouter";
import { fetchWorkbookTickers, type TickerMeta } from "@/lib/fetchWorkbookTickers";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { BasketPriceOnlyNote, BasketScopeSelect, useBasketScope } from "@/components/BasketScopeSelect";
import { useBasketOutsiders } from "@/lib/basketMembers";
import { useGroupScope } from "@/lib/useGroupScope";
import { hasScopeFilters, inSelection, LARGE_RUN_NAMES, type ScopeRow } from "@/lib/groupScope";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { TableWindow, SpacerRow } from "@/components/TableWindow";
import { SkippedNames } from "@/components/SkippedNames";
import { RUN_LANES, scopeTargets } from "@/lib/boundedRun";
import { useRunResultsState } from "@/lib/runResultsState";
import { usePersistedState } from "@/lib/persistedState";
import { usePairComboPicker } from "@/lib/usePairComboPicker";
import { splitPairSymbol } from "@/lib/pairSymbol";
import { sendConfigToCharts, toChartMaType, type HandoffIndicator, type HandoffFreq } from "@/lib/chartIndicatorHandoff";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { AlertMeButton } from "@/components/AlertMeButton";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import DateInput from "@/components/DateInput";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColHead } from "@/components/ColHead";
import { msHeader, msFilterLabel, msHelp, slopeOnText, type MsCtx } from "@/lib/maSlopeColumns";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { MA_TYPES, type MaType } from "@/lib/maEngine";
import { DEFAULT_PERIODS } from "@/lib/findBestMA";
import { defaultMaSlopeParams, configLabel, type MaSlopeParams, type SlopeFreq } from "@/lib/maSlope";
import { SLOPE_HORIZONS, defaultPrimaryHorizon, horizonLabel, loadSlopeSeriesFor, type SlopeSeriesData } from "@/lib/maSlopeData";
import MetricChangeControl from "@/components/MetricChangeControl";
import { Hinted } from "@/components/Hinted";
import { isPriceMetric, normalizeMetricParam } from "@shared/metricChange";
import "@/lib/hints/maSlope"; // registers the ma-slope-metric hint
import { analyzeConditioners } from "@/lib/maSlopeConditioners";
import { pctFmt, buildHistogram, type StudyResult } from "@/lib/eventStudy";
import {
  runDeepDiveSweep, runUniverseScan, runMethodologyShootout, tStatOf, statsAt,
  SHOOTOUT_COMBOS, type ConfigEval, type ScanRow, type ScanMode, type ShootoutResult,
} from "@/lib/maSlopeSweep";

const FREQS: Array<{ key: SlopeFreq; label: string }> = [
  { key: "hourly", label: "Hourly" },
  { key: "daily", label: "Daily" },
  { key: "weekly", label: "Weekly" },
  { key: "monthly", label: "Monthly" },
];

type ScanScope = "universe" | "list" | "pairs" | "combos";
const SCOPE_LABEL: Record<ScanScope, string> = {
  universe: "Universe",
  list: "Ticker list",
  pairs: "Pairs",
  combos: "Pair combos",
};

/** Parse free-typed symbols: whitespace/comma separated, any Yahoo symbol.
 *  With pairMode, only "A/B" tokens survive. */
function parseSymbols(text: string, pairMode: boolean): string[] {
  const out: string[] = [];
  for (const tok of text.toUpperCase().split(/[\s,;]+/)) {
    if (!tok) continue;
    if (pairMode) {
      const [a, b] = tok.split("/");
      if (a && b && a !== b && !out.includes(tok)) out.push(`${a}/${b}`);
    } else if (!tok.includes("/") && !out.includes(tok)) {
      out.push(tok);
    }
  }
  return out;
}

const SETTINGS_KEY = "reit-viz:ma-slope:settings";

/** Everything the page persists across sessions (detection + scan config). */
interface PageSettings {
  freq: SlopeFreq;
  det: Omit<MaSlopeParams, "maType" | "period">;
  fixedType: MaType;
  fixedPeriod: number;
  scanKind: "fixed" | "auto";
  autoTypes: MaType[];
  autoPeriods: number[];
  freshBars: number;
  minEvents: number;
  /** Percent of the series (from the end) held out for the OOS check; 0 = off. */
  holdoutPct: number;
  /** As-of replay (YYYY-MM-DD): scan / sweep / shootout load every series as
   *  of that day (what the page showed then). "" = latest. */
  asOf: string;
  ddTypes: MaType[];
  ddPeriods: number[];
  scanScope: ScanScope;
  /** Free-typed symbols for the "Ticker list" scope (any Yahoo symbol). */
  listText: string;
  /** Free-typed "A/B" ratios for the "Pairs" scope. */
  pairsText: string;
  /** Slope turns on this metric, returns on price (docs/metric-expansion-plan.md §3.12). Absent =
   *  price: the key is only written for a metric, so price saves are unchanged. */
  metric?: string;
}

function defaultSettings(): PageSettings {
  const d = defaultMaSlopeParams();
  return {
    freq: "daily",
    det: {
      slopeLookback: d.slopeLookback, measure: d.measure, normalization: d.normalization,
      thresholdMode: d.thresholdMode, thresholdK: d.thresholdK, tCrit: d.tCrit,
      confirmBars: d.confirmBars, minBarsBetween: d.minBarsBetween, detectCurvature: d.detectCurvature,
      trendFilter: d.trendFilter,
    },
    fixedType: "EMA",
    fixedPeriod: 50,
    scanKind: "fixed",
    autoTypes: ["SMA", "EMA", "HMA", "KAMA"],
    autoPeriods: [10, 20, 50, 100, 150, 200],
    freshBars: 3,
    minEvents: 10,
    holdoutPct: 30,
    asOf: "",
    ddTypes: [...MA_TYPES],
    ddPeriods: [...DEFAULT_PERIODS],
    scanScope: "universe",
    listText: "",
    pairsText: "",
  };
}

function loadSettings(): PageSettings {
  const def = defaultSettings();
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return def;
    const p = JSON.parse(raw);
    return {
      ...def, ...p,
      det: { ...def.det, ...(p?.det ?? {}) },
      autoTypes: Array.isArray(p?.autoTypes) ? p.autoTypes.filter((t: any) => MA_TYPES.includes(t)) : def.autoTypes,
      ddTypes: Array.isArray(p?.ddTypes) ? p.ddTypes.filter((t: any) => MA_TYPES.includes(t)) : def.ddTypes,
      autoPeriods: Array.isArray(p?.autoPeriods) ? p.autoPeriods.filter((n: any) => Number.isFinite(n) && n >= 2) : def.autoPeriods,
      ddPeriods: Array.isArray(p?.ddPeriods) ? p.ddPeriods.filter((n: any) => Number.isFinite(n) && n >= 2) : def.ddPeriods,
      scanScope: p?.scanScope in SCOPE_LABEL ? p.scanScope : def.scanScope,
    };
  } catch {
    return def;
  }
}

// ── Persisted run results (survive unmount / reload) ─────────────────────────
// A ConfigEval carries up to four event studies (per-event forward returns,
// per-horizon distributions, the average path) — ~100KB each on a 10y daily
// series — and a deep dive ranks ~200 of them, a shootout 7× that. localStorage
// can't hold that, so the stored copy keeps the ranked-table fields for EVERY
// config and the full study payload only for the leading (best-ranked) configs
// up to a byte budget; the detail panel hides itself for a restored config
// whose studies were dropped. Results are ranked before they reach the page,
// so "leading" = "top-scored" and the default selection (row 0) always keeps
// its detail.
const DEEP_DETAIL_BUDGET = 1_200_000;
/** Per-combo budget — the shootout stores seven full grids. */
const SHOOTOUT_DETAIL_BUDGET = 120_000;

/** Ranked-table fields only: studies and event lists dropped. */
function slimConfigRow(c: ConfigEval): unknown {
  const { upStudy: _u, downStudy: _d, curvUpStudy: _cu, curvDownStudy: _cd, ...rest } = c;
  return { ...rest, events: [], eventDates: [], curvUpStudy: null, curvDownStudy: null };
}

/** Leading configs keep their full payload until `budget` JSON chars are
 *  spent (the first one always does); the rest keep ranked-table fields. */
function slimConfigs(cfgs: ConfigEval[], budget: number): unknown[] {
  let used = 0;
  return cfgs.map((c, i) => {
    if (i === 0 || used < budget) {
      const size = JSON.stringify(c).length;
      if (i === 0 || used + size <= budget) { used += size; return c; }
      used = budget;
    }
    return slimConfigRow(c);
  });
}

/** Per-horizon tables only (what the expanded scan row renders). */
function slimStudyStats(s: StudyResult): StudyResult {
  return { events: [], stats: s.stats, distribution: {}, avgPath: [], baseline: s.baseline };
}

/** Scan rows keep what the table, the expanded horizon tables and the
 *  "Chart" hand-off read (slope events + dates); curvature studies and the
 *  per-event payload are dropped. */
function slimScanRows(rows: ScanRow[]): unknown[] {
  return rows.map((r) => {
    const b = r.best;
    if (!b) return r;
    const events: ConfigEval["events"] = [];
    const eventDates: string[] = [];
    b.events.forEach((e, i) => {
      if (e.kind === "slope") { events.push(e); eventDates.push(b.eventDates[i]); }
    });
    return {
      ...r,
      best: {
        ...b, events, eventDates,
        upStudy: slimStudyStats(b.upStudy), downStudy: slimStudyStats(b.downStudy),
        curvUpStudy: null, curvDownStudy: null,
      },
    };
  });
}

/** The shootout box holds at most one result set (null ↔ empty box). */
function slimShootout(box: ShootoutResult[][]): unknown[] {
  return box.map((combos) => combos.map((c) => ({
    ...c,
    results: slimConfigs(c.results, SHOOTOUT_DETAIL_BUDGET),
    summary: { ...c.summary, best: c.summary.best ? slimConfigRow(c.summary.best) : null },
  })));
}

const fmtT = (t: number) => (Number.isFinite(t) ? t.toFixed(2) : "—");
/** Trade-side events / % up / avg return on the SAME window as edge, t and
 *  score (the train window when the holdout split is on). Rows restored from
 *  before rankN existed fall back to the whole-history study. */
function tradeSideStats(b: ConfigEval, primaryH: number): { n: number; pUp: number; mean: number } {
  if (typeof b.rankN === "number") {
    return { n: b.rankN, pUp: typeof b.rankPUp === "number" ? b.rankPUp : NaN, mean: typeof b.rankMean === "number" ? b.rankMean : NaN };
  }
  const s = statsAt(b.side === "up" ? b.upStudy : b.downStudy, primaryH);
  return { n: b.side === "up" ? b.nUp : b.nDown, pUp: s?.pUp ?? NaN, mean: s?.mean ?? NaN };
}
const fmtPUp = (s: { pUp: number } | undefined) =>
  s && Number.isFinite(s.pUp) ? `${(s.pUp * 100).toFixed(0)}%` : "—";
const edgeClass = (v: number) => (!Number.isFinite(v) ? "" : v > 0 ? "text-chart-2" : "text-destructive");
const inputCls = "bg-background border border-border rounded px-2 py-1 text-xs w-full";
const selectCls = "bg-background border border-border rounded px-1.5 py-1 text-xs";
const btnCls = "inline-flex items-center gap-1.5 rounded border border-border px-3 py-1.5 text-xs hover:bg-muted/50 disabled:opacity-50";
/** Small research→Charts / screen verbs (docs §8.2/§8.3, Phase 2b). */
const miniBtnCls = "inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-[10px] hover:bg-muted/50 disabled:opacity-40 disabled:cursor-not-allowed";
const PLOT_TITLE = "Plot this config on Charts (indicator + entries) — Charts shows ← Back to Research";
const EVAL_STALE_TITLE = "Inputs changed since the last Evaluate — re-run Evaluate to plot";
const SCREEN_TITLE = "Screen the universe for names firing this config now";
const PAIR_PLOT_TITLE = "Pair rows can't carry indicators to Charts — use Chart (pair-ratio pane with the inflection markers)";
// Charts research views can't be opened on hourly bars, so an hourly config would draw an
// N-DAY MA under an N-hour signal (frequency plan F1-G).
const HOURLY_PLOT_TITLE = "Plot can't draw an hourly MA on Charts (the research view opens on daily bars) — use Send to Charts for the flip dates, or run daily / weekly / monthly";
const metricPlotTitle = (m: string) => `Plot draws the MA on the price chart, but these flips are on ${m}; use Chart (the flip dates as markers)`;

const handoffFreqOf = (f: SlopeFreq): HandoffFreq => (f === "weekly" || f === "monthly" ? f : "chart");

/** MA line + the registry MA-Slope pane for a slope config — what Charts can draw of it. */
function slopeHandoffIndicators(p: MaSlopeParams, f: SlopeFreq): HandoffIndicator[] {
  const freq = handoffFreqOf(f);
  const out: HandoffIndicator[] = [];
  const key = toChartMaType(p.maType);
  if (key) out.push({ kind: "ma", maType: key, period: p.period, freq });
  out.push({
    kind: "registry",
    id: "maslope",
    params: { period: p.period, maType: Math.max(0, MA_TYPES.indexOf(p.maType)), lookback: p.slopeLookback },
    freq,
  });
  return out;
}

function DirBadge({ direction, kind }: { direction: "up" | "down"; kind: "slope" | "curvature" }) {
  const up = direction === "up";
  return (
    <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] ${
      up ? "border-chart-2/40 bg-chart-2/10 text-chart-2" : "border-destructive/40 bg-destructive/10 text-destructive"
    }`}>
      {up ? "▲" : "▼"} {kind === "curvature" ? "curv" : "slope"}
    </span>
  );
}

/** Out-of-sample verdict cell: holdout edge + confirm mark. */
// ─── Column filters (values in DISPLAYED units: pUp shown as % → ×100;
//     edges/means are already % / pp) ─────────────────────────────────────────
const sideLabel = (side: "up" | "down") => (side === "up" ? "LONG↑" : "SHORT↓");
const ddConfigColumns = (c: MsCtx): FilterColumn<ConfigEval>[] => [
  { key: "config", type: "text", label: msFilterLabel("config", c), get: (r) => configLabel(r.params) },
  { key: "nUp", type: "num", label: msFilterLabel("nUp", c), get: (r) => r.nUp },
  { key: "nDown", type: "num", label: msFilterLabel("nDown", c), get: (r) => r.nDown },
  { key: "perYear", type: "num", label: msFilterLabel("perYear", c), get: (r) => r.eventsPerYear },
  { key: "side", type: "cat", label: msFilterLabel("side", c), get: (r) => sideLabel(r.side) },
  { key: "edge", type: "num", label: msFilterLabel("edge", c), get: (r) => r.edge },
  { key: "t", type: "num", label: msFilterLabel("t", c), get: (r) => r.tStat },
  { key: "score", type: "num", label: msFilterLabel("score", c), get: (r) => r.score },
  { key: "oos", type: "num", label: msFilterLabel("oos", c), get: (r) => r.holdout?.hoEdge ?? null },
  { key: "last", type: "date", label: msFilterLabel("last", c), get: (r) => r.lastEvent?.dailyDate ?? null },
];
type StudyEvent = StudyResult["events"][number];

function OosCell({ holdout }: { holdout: ConfigEval["holdout"] }) {
  if (!holdout) return <span className="text-muted-foreground">—</span>;
  const { hoEdge, hoN, confirmed } = holdout;
  if (!Number.isFinite(hoEdge)) return <span className="text-muted-foreground" title={`holdout events: ${hoN}`}>—</span>;
  return (
    <span className={edgeClass(hoEdge)} title={`Holdout edge on ${hoN} unseen events (t ${fmtT(holdout.hoT)}), split at ${holdout.splitDate}`}>
      {confirmed === true ? "✓ " : confirmed === false ? "✗ " : ""}
      {`${hoEdge > 0 ? "+" : ""}${hoEdge.toFixed(2)}pp`}
      <span className="text-muted-foreground text-[9px]"> ({hoN})</span>
    </span>
  );
}

/** Shared detection-parameter editor (scan + deep-dive). */
function DetectionControls({ det, onChange }: {
  det: PageSettings["det"];
  onChange: (d: PageSettings["det"]) => void;
}) {
  const num = (v: string, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  return (
    <div className="flex flex-wrap items-end gap-3 text-xs">
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground text-[10px]">Slope lookback (bars)</span>
        <input type="number" min={1} max={30} className={`${inputCls} w-20`} value={det.slopeLookback}
          onChange={(e) => onChange({ ...det, slopeLookback: Math.max(1, num(e.target.value, det.slopeLookback)) })} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground text-[10px]"
          title="MAD hysteresis: adaptive dead zone of ±k·MAD of the slope's own history. t-stat: significance gate — fire only when the regression slope's t-statistic escapes ±t.">
          Trigger
        </span>
        <select className={selectCls} value={det.thresholdMode ?? "mad"}
          onChange={(e) => onChange({ ...det, thresholdMode: e.target.value as "mad" | "tstat" })} data-testid="det-trigger-mode">
          <option value="mad">MAD hysteresis</option>
          <option value="tstat">t-stat gate</option>
        </select>
      </label>
      {(det.thresholdMode ?? "mad") === "mad" ? (
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground text-[10px]" title="Hysteresis width in slope-MAD units. 0 = raw sign flip.">Threshold k (MAD)</span>
          <input type="number" min={0} max={3} step={0.1} className={`${inputCls} w-20`} value={det.thresholdK}
            onChange={(e) => onChange({ ...det, thresholdK: Math.max(0, num(e.target.value, det.thresholdK)) })} />
        </label>
      ) : (
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground text-[10px]" title="Dead-zone half-width in t-statistic units (2 ≈ 95% significance of the slope vs zero).">Critical t</span>
          <input type="number" min={0.5} max={6} step={0.25} className={`${inputCls} w-20`} value={det.tCrit ?? 2}
            onChange={(e) => onChange({ ...det, tCrit: Math.max(0.5, num(e.target.value, det.tCrit ?? 2)) })} />
        </label>
      )}
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground text-[10px]">Confirm bars</span>
        <input type="number" min={1} max={10} className={`${inputCls} w-16`} value={det.confirmBars}
          onChange={(e) => onChange({ ...det, confirmBars: Math.max(1, num(e.target.value, det.confirmBars)) })} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground text-[10px]">Min bars between</span>
        <input type="number" min={0} max={60} className={`${inputCls} w-16`} value={det.minBarsBetween}
          onChange={(e) => onChange({ ...det, minBarsBetween: Math.max(0, num(e.target.value, det.minBarsBetween)) })} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground text-[10px]" title="diff = MA change over the lookback (least lag); regress = OLS slope of the MA (steadier for short periods on hourly); kalman = local-linear Kalman trend of log(MA) (max smoothness per unit of lag)">Slope measure</span>
        <select className={selectCls} value={det.measure}
          onChange={(e) => onChange({ ...det, measure: e.target.value as "diff" | "regress" | "kalman" })} data-testid="det-measure">
          <option value="diff">diff</option>
          <option value="regress">regress</option>
          <option value="kalman">kalman</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground text-[10px]" title="MA level: slope in bps/bar of the MA (comparable across price levels). ATR: slope as % of ATR(14) per bar (volatility units — a steep slope in a quiet name counts for more).">Normalize by</span>
        <select className={selectCls} value={det.normalization ?? "ma"}
          onChange={(e) => onChange({ ...det, normalization: e.target.value as "ma" | "atr" })} data-testid="det-normalization">
          <option value="ma">MA level</option>
          <option value="atr">ATR</option>
        </select>
      </label>
      <label className="flex items-center gap-1.5 pb-1">
        <input type="checkbox" checked={det.detectCurvature}
          onChange={(e) => onChange({ ...det, detectCurvature: e.target.checked })} />
        <span className="text-[10px] text-muted-foreground" title="Also detect flips in the slope's slope — earlier accel/decel warnings">Curvature events</span>
      </label>
    </div>
  );
}

function TypeChecklist({ selected, onChange }: { selected: MaType[]; onChange: (t: MaType[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {MA_TYPES.map((t) => {
        const on = selected.includes(t);
        return (
          <button key={t} type="button"
            className={`rounded border px-1.5 py-0.5 text-[10px] ${on ? "border-primary/60 bg-primary/15 text-foreground" : "border-border text-muted-foreground hover:bg-muted/40"}`}
            onClick={() => onChange(on ? selected.filter((x) => x !== t) : [...selected, t])}>
            {t}
          </button>
        );
      })}
    </div>
  );
}

const HZ_CTX: MsCtx = { h: "" };

/** Study-side per-horizon stats table (event vs unconditional baseline). */
function HorizonTable({ study, freq }: { study: StudyResult; freq: SlopeFreq }) {
  return (
    <table className="text-[10px] font-mono border-collapse">
      <thead>
        <tr className="text-muted-foreground">
          {(["horizon", "events", "mean", "median", "pUp", "iqr", "base", "edge", "t"] as const).map((k, i) => (
            <th key={k} className={`${i === 0 ? "text-left py-0.5" : "text-right"} pr-3 align-bottom font-normal`}>
              <ColHead col={`hz-${k}`} label={msHeader(`hz.${k}`, HZ_CTX)} hint={msHelp(`hz.${k}`, HZ_CTX)} align={i === 0 ? "left" : "right"} />
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {study.stats.map((s) => {
          const base = study.baseline.find((b) => b.horizon === s.horizon);
          const edge = s.count > 0 && base && Number.isFinite(base.mean) ? s.mean - base.mean : NaN;
          return (
            <tr key={s.horizon} className="border-b border-border/40">
              <td className="pr-3 py-0.5">{horizonLabel(freq, s.horizon)}</td>
              <td className="text-right pr-3">{s.count}</td>
              <td className={`text-right pr-3 ${edgeClass(s.mean)}`}>{pctFmt(s.mean)}</td>
              <td className="text-right pr-3">{pctFmt(s.median)}</td>
              <td className="text-right pr-3">{fmtPUp(s)}</td>
              <td className="text-right pr-3 text-muted-foreground">{pctFmt(s.p25, 1)}/{pctFmt(s.p75, 1)}</td>
              <td className="text-right pr-3 text-muted-foreground">{base ? pctFmt(base.mean) : "—"}</td>
              <td className={`text-right pr-3 font-semibold ${edgeClass(edge)}`}>
                {Number.isFinite(edge) ? `${edge > 0 ? "+" : ""}${edge.toFixed(2)}pp` : "—"}
              </td>
              <td className="text-right pr-3">{fmtT(tStatOf(s))}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export default function MaSlope() {
  const [settings, setSettings] = useState<PageSettings>(loadSettings);
  useEffect(() => {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch {}
  }, [settings]);
  const set = <K extends keyof PageSettings>(k: K, v: PageSettings[K]) => setSettings((s) => ({ ...s, [k]: v }));

  const freq = settings.freq;
  // Slope turns on a metric (docs/metric-expansion-plan.md §3.12): "close" = price, the old page.
  const metricSel = isPriceMetric(settings.metric) ? "close" : String(settings.metric);
  const onMetric = metricSel !== "close";
  /** Bumped by a metric switch: an in-flight scan / sweep / shootout then drops its results. */
  const runTag = useRef(0);
  const [tab, setTab] = useState<"scan" | "deep">("scan");
  const [primaryH, setPrimaryH] = useState<number>(() => defaultPrimaryHorizon(loadSettings().freq));
  useEffect(() => setPrimaryH(defaultPrimaryHorizon(freq)), [freq]);

  const scope = useBasketScope("reit-viz:basket-scope:/ma-slope");
  const [workbook, setWorkbook] = useState<TickerMeta[]>([]);
  useEffect(() => {
    let active = true;
    fetchWorkbookTickers().then((t) => { if (active) setWorkbook(t); }).catch(() => {});
    return () => { active = false; };
  }, []);
  // ── Scan targets: universe (group scope + basket), free ticker list (any
  //    Yahoo symbol), explicit A/B pairs, or all pair combos ──
  const scanScope = settings.scanScope;
  const group = useGroupScope(workbook as ScopeRow[], "ma-slope");
  const combo = usePairComboPicker(workbook, scanScope === "combos", "ma-slope");

  const basketOutside = useBasketOutsiders(scope.members, workbook, group.pool);
  const basketExtras = useMemo(() => inSelection(basketOutside, group.selection), [basketOutside, group.selection]);
  const liveUniverse = useMemo(
    () => scopeTargets(group.rowsWithBasket(!!scope.members), { inScope: scope.inScope, manual: group.manual, extras: basketExtras }).map((t) => t.ticker.toUpperCase()),
    [group.members, group.rowsWithBasket, group.manual, scope.inScope, scope.members, basketExtras],
  );
  // A template's exact saved list replaces the live definition (lib/universePin); pool = every row the scope could reach.
  const universePin = useUniversePin();
  const poolTickers = useMemo(
    () => scopeTargets([...group.pool, ...basketOutside, ...(workbook as ScopeRow[])], { inScope: () => true, manual: new Set() }).map((t) => t.ticker.toUpperCase()),
    [group.pool, basketOutside, workbook],
  );
  const universe = useMemo(
    () => (universePin.exact ? universePin.pick(poolTickers, (t) => t) : liveUniverse),
    [universePin.exact, universePin.pick, poolTickers, liveUniverse],
  );

  const targets = useMemo<string[]>(() => {
    switch (scanScope) {
      case "universe": return universe;
      case "list": return parseSymbols(settings.listText, false);
      case "pairs": return parseSymbols(settings.pairsText, true);
      case "combos": return combo.pairs.map((p) => `${p.a}/${p.b}`);
    }
  }, [scanScope, universe, settings.listText, settings.pairsText, combo.pairs]);

  /** Saved scope, or the fields state used before the group scope (always the workbook). */
  const restoreGroup = useCallback((c: any) => {
    if (c?.groupScope) group.hydrate(c.groupScope);
    else if (c?.classFilters || c?.geo) {
      group.hydrate({
        source: "workbook", filters: c.classFilters,
        nations: Array.isArray(c.geo?.nations) ? c.geo.nations : undefined,
        exchanges: Array.isArray(c.geo?.exchanges) ? c.geo.exchanges : undefined,
      });
    }
  }, [group.hydrate]);

  // ── Universe scan state ────────────────────────────────────────────────────
  const { results: scanRows, setResults: setScanRows, persistResults: persistScanRows } =
    useRunResultsState<ScanRow>("maslope:scanRows", slimScanRows);
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<[number, number] | null>(null);
  const [freshOnly, setFreshOnly] = useState(false);
  const [expandedRow, setExpandedRow] = usePersistedExpanded<string | null>("ma-slope", null);
  const scanCancel = useRef({ current: false });
  const sort = useTableSort<ScanRow>("score", "desc", "desc", "ma-slope-scan");
  // Hit%/Mean read the primary horizon, so the getters follow primaryH; the OOS
  // column only exists while the holdout split is on.
  // The metric the rows on screen came from (never the live picker): scan rows / deep configs carry it.
  const scanOn = useMemo(() => scanRows.find((r) => r.metric)?.metric, [scanRows]);
  const msCtx = useMemo<MsCtx>(() => ({ h: horizonLabel(freq, primaryH), holdout: settings.holdoutPct > 0, ...(scanOn ? { on: scanOn } : {}) }), [freq, primaryH, settings.holdoutPct, scanOn]);
  const scanColumns = useMemo<FilterColumn<ScanRow>[]>(() => {
    const c = msCtx;
    const ok = (r: ScanRow) => (r.status === "ok" ? r.best : null);
    const sideStats = (r: ScanRow) => { const b = ok(r); return b ? tradeSideStats(b, primaryH) : undefined; };
    const cols: FilterColumn<ScanRow>[] = [
      { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
      { key: "config", type: "text", label: "Config", get: (r) => { const b = ok(r); return b ? `${configLabel(b.params)} ${sideLabel(b.side)}` : null; } },
      { key: "last", type: "date", label: msFilterLabel("last", c), get: (r) => ok(r)?.lastEvent?.dailyDate ?? null },
      { key: "perYear", type: "num", label: msFilterLabel("perYear", c), get: (r) => ok(r)?.eventsPerYear ?? null },
      { key: "n", type: "num", label: msFilterLabel("n", c), get: (r) => sideStats(r)?.n ?? null },
      { key: "hit", type: "num", label: msFilterLabel("hit", c), get: (r) => { if (!ok(r)) return null; const st = sideStats(r); return st && Number.isFinite(st.pUp) ? st.pUp * 100 : null; } },
      { key: "mean", type: "num", label: msFilterLabel("mean", c), get: (r) => { if (!ok(r)) return null; const st = sideStats(r); return st && Number.isFinite(st.mean) ? st.mean : null; } },
      { key: "edge", type: "num", label: msFilterLabel("edge", c), get: (r) => ok(r)?.edge ?? null },
      { key: "t", type: "num", label: msFilterLabel("t", c), get: (r) => ok(r)?.tStat ?? null },
      { key: "score", type: "num", label: msFilterLabel("score", c), get: (r) => ok(r)?.score ?? null },
    ];
    if (settings.holdoutPct > 0) cols.push({ key: "oos", type: "num", label: msFilterLabel("oos", c), get: (r) => ok(r)?.holdout?.hoEdge ?? null });
    return cols;
  }, [primaryH, settings.holdoutPct, msCtx]);
  const cfScan = useColumnFilters(scanColumns, { persistKey: "ma-slope-scan" });

  // Template snapshot (PagePresets) — also what an alert reopens the page with.
  const captureTemplate = () => ({
    settings, primaryH, tab, ddTicker,
    combo: combo.serialize(),
    groupScope: group.serialize(),
    basketId: scope.basketId,
    colFiltersScan: cfScan.filters,
    colFiltersConfigs: cfConfigs.filters,
    colFiltersEvents: cfEvents.filters,
  });
  // Nightly alert: exactly the runUniverseScan input runScan builds. A plain
  // basket universe (no class/geo narrowing) follows the basket; anything else
  // keeps today's resolved names.
  const buildAlertSpec = () => {
    if (!targets.length) return { error: "Nothing to scan — pick a universe, list or pairs first." };
    if (settings.asOf) return { error: "Clear the as-of date first — a nightly alert runs on each night's data." };
    const det = settings.det;
    const mode: ScanMode = settings.scanKind === "fixed"
      ? { kind: "fixed", params: { ...det, maType: settings.fixedType, period: settings.fixedPeriod } }
      : { kind: "auto", types: settings.autoTypes, periods: settings.autoPeriods, baseParams: det };
    const narrowed = group.source === "global" || hasScopeFilters(group.selection) || group.manual.size > 0 || group.limit != null;
    const live = scanScope === "universe" && !!scope.basketId && !narrowed && !universePin.exact;
    return {
      spec: {
        targets, universe: live ? { kind: "basket", id: scope.basketId } : { kind: "list" },
        freq, mode, freshBars: settings.freshBars, primaryHorizonBars: primaryH, minEvents: settings.minEvents, holdoutFrac: settings.holdoutPct / 100,
        // Slope turns on a metric (absent = price); returns stay on price.
        ...(onMetric ? { metric: metricSel } : {}),
      },
      summary: `Every night: scan ${live ? "the basket's current names" : `these ${targets.length} names`} for a fresh inflection${onMetric ? ` on ${metricSel} (returns on price)` : ""} (within ${settings.freshBars} bars) and report the new ones.`,
    };
  };

  const runScan = async () => {
    if (scanning || !targets.length) return;
    const tag = runTag.current;
    scanCancel.current = { current: false };
    setScanning(true);
    setScanRows([]);
    setExpandedRow(null);
    setScanProgress([0, targets.length]);
    const det = settings.det;
    const mode: ScanMode = settings.scanKind === "fixed"
      ? { kind: "fixed", params: { ...det, maType: settings.fixedType, period: settings.fixedPeriod } }
      : { kind: "auto", types: settings.autoTypes, periods: settings.autoPeriods, baseParams: det };
    // Mirror of the rows appended to state — persisted once, when the scan
    // ends (complete or cancelled), without waiting for state to flush.
    const collected: ScanRow[] = [];
    // Past a large run the per-event payload would run to hundreds of MB. The
    // table reads the same slim row a reload restores.
    const keep = targets.length >= LARGE_RUN_NAMES ? (r: ScanRow) => slimScanRows([r])[0] as ScanRow : (r: ScanRow) => r;
    // Rows reach the table in batches, so a long run doesn't re-sort per name.
    let buffer: ScanRow[] = [];
    let lastFlush = 0;
    const flush = () => {
      lastFlush = Date.now();
      if (!buffer.length) return;
      const batch = buffer;
      buffer = [];
      setScanRows((rs) => [...rs, ...batch]);
    };
    try {
      await runUniverseScan({
        tickers: targets,
        concurrency: RUN_LANES,
        freq,
        mode,
        freshBars: settings.freshBars,
        primaryHorizonBars: primaryH,
        minEvents: settings.minEvents,
        holdoutFrac: settings.holdoutPct / 100,
        asOf: settings.asOf || undefined,
        ...(onMetric ? { metric: metricSel } : {}),
        onRow: (row) => {
          if (tag !== runTag.current) return; // a metric switch made this run stale
          const kept = keep(row);
          collected.push(kept);
          buffer.push(kept);
          if (Date.now() - lastFlush > 250) flush();
        },
        onProgress: (d, t) => setScanProgress([d, t]),
        cancelRef: scanCancel.current,
      });
    } finally {
      if (tag === runTag.current) {
        flush();
        persistScanRows(collected);
        setScanning(false);
      }
    }
  };

  const baseScanRows = useMemo(() => (freshOnly ? scanRows.filter((r) => r.fresh) : scanRows), [scanRows, freshOnly]);
  const noDataNames = useMemo(
    () => scanRows.filter((r) => r.status !== "ok").map((r) => ({ ticker: r.ticker, reason: r.reason ?? (r.status === "no-hourly" ? "no usable hourly data (need 250+ bars)" : "no price data") })),
    [scanRows],
  );
  const visibleScanRows = useMemo(() => {
    const rows = cfScan.apply(baseScanRows);
    return sort.apply(rows, (r, key) => {
      const b = r.best;
      switch (key) {
        case "ticker": return r.ticker;
        case "config": return b ? `${b.maType}${String(b.period).padStart(3, "0")}` : null;
        case "last": return b?.lastEvent ? -b.barsSinceLast : null;
        case "n": return b ? tradeSideStats(b, primaryH).n : null;
        case "perYear": return b?.eventsPerYear ?? null;
        case "hit": {
          const s = b ? tradeSideStats(b, primaryH) : undefined;
          return s && Number.isFinite(s.pUp) ? s.pUp : null;
        }
        case "mean": {
          const s = b ? tradeSideStats(b, primaryH) : undefined;
          return s && Number.isFinite(s.mean) ? s.mean : null;
        }
        case "edge": return b && Number.isFinite(b.edge) ? b.edge : null;
        case "t": return b && Number.isFinite(b.tStat) ? b.tStat : null;
        case "score": return b && Number.isFinite(b.score) ? b.score : null;
        case "oos": return b?.holdout && Number.isFinite(b.holdout.hoEdge) ? b.holdout.hoEdge : null;
        default: return null;
      }
    });
  }, [baseScanRows, cfScan.apply, sort, primaryH]);

  const sendToCharts = (symbol: string, cfg: ConfigEval, kinds: Array<"slope" | "curvature">) => {
    // Research view: the symbol's price, or a pair's A/B ratio (its pane
    // anchors on leg A, where the markers are keyed).
    const legs = splitPairSymbol(symbol);
    const anchor = legs ? legs[0] : symbol;
    const signals = cfg.events
      .map((e, i) => ({ e, date: cfg.eventDates[i] }))
      .filter(({ e, date }) => kinds.includes(e.kind) && !!date)
      .map(({ e, date }) => ({ ticker: anchor, date, direction: e.direction, type: e.kind, label: `${e.direction === "up" ? "▲" : "▼"} ${e.kind}` }));
    if (!signals.length) return;
    sendConfigToCharts({
      ticker: legs ? `${legs[0]}/${legs[1]}` : symbol,
      label: `MA Slope ${symbol} ${configLabel(cfg.params)}${cfg.metric ? ` on ${cfg.metric}` : ""} ${freq} · ${signals.length} inflections${settings.asOf ? ` @ ${settings.asOf}` : ""}`,
      source: "research:maslope",
      indicators: [],
      signals,
    });
  };

  // "Plot": indicator hand-off (MA line + MA-Slope pane) plus the config's
  // dated inflections as entries — single symbols only (pairs keep "Chart").
  const plotOnCharts = (symbol: string, cfg: ConfigEval, kinds: Array<"slope" | "curvature">) => {
    const sym = symbol.trim().toUpperCase();
    if (!sym || sym.includes("/") || freq === "hourly") return;
    const signals = cfg.events
      .map((e, i) => ({ e, date: cfg.eventDates[i] }))
      .filter(({ e, date }) => kinds.includes(e.kind) && !!date)
      .map(({ e, date }) => ({ date, direction: e.direction, type: e.kind, label: `${e.direction === "up" ? "▲" : "▼"} ${e.kind}` }));
    sendConfigToCharts({
      ticker: sym,
      label: `MA Slope ${configLabel(cfg.params)} ${freq}${settings.asOf ? ` @ ${settings.asOf}` : ""}`,
      source: "research:maslope",
      indicators: slopeHandoffIndicators(cfg.params, freq),
      signals: signals.length ? signals : undefined,
    });
  };

  // ── Deep dive state ────────────────────────────────────────────────────────
  // The ticker lives next to its persisted results: a restored sweep is
  // labelled with it and "Send to Charts" anchors on it.
  const [ddTicker, setDdTicker] = usePersistedState<string>("maslope:ddTicker", "");
  // Plot-freshness guard: ddTicker doubles as the input box and freq is live,
  // so Plot / Send are only enabled while both still match the last completed
  // run. Persisted beside the results so a reload keeps them usable.
  const [evalRanKey, setEvalRanKey] = usePersistedState<string | null>("maslope:ddRanKey", null);
  // A metric run keys on its metric too (price keys unchanged), so a metric switch marks Plot / Send stale.
  const evalKeyOf = (ticker: string) => JSON.stringify(onMetric ? [ticker, freq, metricSel] : [ticker, freq]);
  const evalPlotKey = evalKeyOf(ddTicker.trim().toUpperCase());
  const evalPlotStale = evalRanKey !== evalPlotKey;
  /** Key of the last completed shootout (its combos load into the deep-dive results). */
  const [shootoutRanKey, setShootoutRanKey] = usePersistedState<string | null>("maslope:shootoutRanKey", null);
  const [ddRunning, setDdRunning] = useState(false);
  const [ddProgress, setDdProgress] = useState<[number, number] | null>(null);
  const { results: ddResults, setResults: setDdResults, persistResults: persistDdResults } =
    useRunResultsState<ConfigEval>("maslope:deepResult", (rows) => slimConfigs(rows, DEEP_DETAIL_BUDGET));
  const [ddError, setDdError] = useState<string | null>(null);
  const [ddSelectedKey, setDdSelectedKey] = useState<string | null>(null);
  const [ddSide, setDdSide] = useState<"up" | "down" | "curvUp" | "curvDown">("up");
  const ddCancel = useRef({ current: false });
  /** Series the current deep-dive/shootout ran on — feeds the conditioner study. */
  const deepDataRef = useRef<SlopeSeriesData | null>(null);
  /** Template apply queues a run here; the effects below fire only after the
   *  applied settings/primaryH have committed (a direct call would run with
   *  the pre-apply grid/targets). */
  const [autoRunSymbol, setAutoRunSymbol] = useState<string | null>(null);
  const [autoRunScan, setAutoRunScan] = useState(false);
  // A template restores a scope, and a big group waits for the Scan button.
  const autoRunFromTemplate = useRef(false);

  // ── Methodology shootout state ──
  // Boxed in a 1-element array so the persisted store stays array-shaped:
  // null (never run) ↔ empty box, [] (cancelled before the first combo) ↔ [[]].
  const { results: shootoutBox, setResults: setShootoutBox, persistResults: persistShootoutBox } =
    useRunResultsState<ShootoutResult[]>("maslope:shootout", slimShootout);
  const shootout: ShootoutResult[] | null = shootoutBox[0] ?? null;
  const setShootout = (v: ShootoutResult[] | null) => setShootoutBox(v ? [v] : []);
  const [shootoutRunning, setShootoutRunning] = useState(false);
  const [shootoutProgress, setShootoutProgress] = useState<[number, number, number, number] | null>(null);
  const [shootoutActive, setShootoutActive] = useState<string | null>(null);

  const deepSelected = useMemo(
    () => ddResults.find((r) => r.key === ddSelectedKey) ?? ddResults[0] ?? null,
    [ddResults, ddSelectedKey],
  );

  /** The metric control (§3.12). A switch drops every in-flight run and clears the scan, the
   *  deep dive and the shootout, so price results never sit under metric labels (or the reverse).
   *  A metric takes daily bars when hourly was on (hourly is price only). Price removes the key. */
  const metricRef = useRef(metricSel);
  metricRef.current = metricSel;
  const changeMetric = (next: string) => {
    const m = normalizeMetricParam(next);
    if (m === metricRef.current) return;
    metricRef.current = m;
    runTag.current++;
    scanCancel.current.current = true;
    ddCancel.current.current = true;
    setSettings((s) => {
      const { metric: _old, ...rest } = s;
      return m === "close" ? rest : { ...rest, metric: m, freq: s.freq === "hourly" ? "daily" : s.freq };
    });
    setScanning(false); setScanProgress(null); setScanRows([]); persistScanRows([]); setExpandedRow(null);
    setDdRunning(false); setDdProgress(null); setDdResults([]); persistDdResults([]); setDdSelectedKey(null); setDdError(null);
    setShootoutRunning(false); setShootoutProgress(null); setShootout(null); persistShootoutBox([]); setShootoutActive(null);
    setEvalRanKey(null); setShootoutRanKey(null);
    deepDataRef.current = null;
  };

  const runDeepDive = async (tickerArg?: string, prefill?: { maType: MaType; period: number }) => {
    const ticker = (tickerArg ?? ddTicker).trim().toUpperCase();
    if (!ticker || ddRunning) return;
    setDdTicker(ticker);
    setEvalRanKey(null);
    const startKey = evalKeyOf(ticker);
    const tag = runTag.current;
    ddCancel.current = { current: false };
    setDdRunning(true);
    setDdError(null);
    setDdResults([]);
    setDdSelectedKey(null);
    setDdProgress(null);
    try {
      const got = await loadSlopeSeriesFor(ticker, freq, settings.asOf || undefined, onMetric ? metricSel : undefined);
      if (tag !== runTag.current) return;
      if (!got.ok) {
        setDdError(
          onMetric
            ? `${ticker}: ${got.reason}.`
            : freq === "hourly"
              ? `No usable hourly data for ${ticker} (need ≥250 aligned bars).`
              : ticker.includes("/")
                ? `No price data for ${ticker} (need both legs + ≥60 overlapping days).`
                : `No price data for ${ticker}.`,
        );
        return;
      }
      const data = got.data;
      deepDataRef.current = data;
      // A prefilled config (scan row / MA Cross handoff) is swept even when the
      // grid doesn't contain it, for this run only.
      const baseTypes = settings.ddTypes.length ? settings.ddTypes : [...MA_TYPES];
      const basePeriods = settings.ddPeriods.length ? settings.ddPeriods : [...DEFAULT_PERIODS];
      const results = await runDeepDiveSweep({
        data,
        types: prefill && !baseTypes.includes(prefill.maType) ? [...baseTypes, prefill.maType] : baseTypes,
        periods: prefill && !basePeriods.includes(prefill.period) ? [...basePeriods, prefill.period].sort((a, b) => a - b) : basePeriods,
        baseParams: settings.det,
        primaryHorizonBars: primaryH,
        minEvents: settings.minEvents,
        holdoutFrac: settings.holdoutPct / 100,
        onProgress: (d, t) => setDdProgress([d, t]),
        cancelRef: ddCancel.current,
      });
      if (tag !== runTag.current) return;
      setDdResults(results);
      persistDdResults(results);
      setEvalRanKey(startKey);
      if (prefill) {
        const match = results.find((r) => r.maType === prefill.maType && r.period === prefill.period);
        if (match) setDdSelectedKey(match.key);
      }
    } catch (e: any) {
      setDdError(String(e?.message ?? e));
    } finally {
      setDdRunning(false);
    }
  };

  // ── MA Cross Evaluate <-> Deep Dive (lib/maHandoff) ──
  const [, setLocation] = useLocation();
  const [autoRunPrefill, setAutoRunPrefill] = useState<{ maType: MaType; period: number } | null>(null);
  useAlertApply(MASLOPE_DEEP_HANDOFF, (c: MaSlopeDeepHandoff) => {
    if (!c?.ticker || !c.maType || !(c.period > 0)) return;
    setTab("deep");
    // The handoff carries no metric (MA Cross runs on price): absent = price.
    changeMetric("close");
    if (c.freq) set("freq", c.freq);
    setDdTicker(c.ticker);
    setAutoRunPrefill({ maType: c.maType, period: c.period });
    setAutoRunSymbol(c.ticker);
  });
  const sendToMaCross = (r: any, side: string) => {
    const f = crossFreqOf(freq);
    if (!f || !r) return;
    stashAlertApply(MACROSS_EVAL_HANDOFF, {
      ticker: ddTicker.trim().toUpperCase(), maType: r.maType, period: r.period,
      slopeLookback: r.params?.slopeLookback ?? 5,
      family: side.startsWith("curv") ? "curvature" : "slope",
      side: side === "down" || side === "curvDown" ? "short" : "long",
      freq: f,
    } satisfies MaCrossEvalHandoff);
    setLocation("/ma-crossover");
  };

  useEffect(() => {
    if (!autoRunSymbol || ddRunning) return;
    setAutoRunSymbol(null);
    const prefill = autoRunPrefill;
    setAutoRunPrefill(null);
    void runDeepDive(autoRunSymbol, prefill ?? undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRunSymbol]);

  // Scan auto-run waits for targets to materialize (the workbook fetch may
  // still be in flight right after a reload+apply); once the pool exists —
  // or turns out empty with the workbook loaded — the flag is consumed.
  useEffect(() => {
    if (!autoRunScan || scanning) return;
    if (!targets.length && !workbook.length) return;
    setAutoRunScan(false);
    const held = autoRunFromTemplate.current && targets.length >= LARGE_RUN_NAMES;
    autoRunFromTemplate.current = false;
    if (targets.length && !held) void runScan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRunScan, targets, workbook.length]);

  const runShootout = async () => {
    const ticker = ddTicker.trim().toUpperCase();
    if (!ticker || ddRunning || shootoutRunning) return;
    setDdTicker(ticker);
    setEvalRanKey(null);
    setShootoutRanKey(null);
    const startKey = evalKeyOf(ticker);
    const tag = runTag.current;
    ddCancel.current = { current: false };
    setShootoutRunning(true);
    setDdError(null);
    setShootout(null);
    setShootoutActive(null);
    setDdResults([]);
    setDdSelectedKey(null);
    try {
      const got = await loadSlopeSeriesFor(ticker, freq, settings.asOf || undefined, onMetric ? metricSel : undefined);
      if (tag !== runTag.current) return;
      if (!got.ok) {
        setDdError(onMetric ? `${ticker}: ${got.reason}.` : freq === "hourly" ? `No usable hourly data for ${ticker} (need ≥250 aligned bars).` : `No price data for ${ticker}.`);
        return;
      }
      const data = got.data;
      deepDataRef.current = data;
      const results = await runMethodologyShootout({
        data,
        types: settings.ddTypes.length ? settings.ddTypes : [...MA_TYPES],
        periods: settings.ddPeriods.length ? settings.ddPeriods : [...DEFAULT_PERIODS],
        baseParams: settings.det,
        primaryHorizonBars: primaryH,
        minEvents: settings.minEvents,
        holdoutFrac: settings.holdoutPct / 100,
        onProgress: (ci, ct, d, t) => setShootoutProgress([ci, ct, d, t]),
        cancelRef: ddCancel.current,
      });
      if (tag !== runTag.current) return;
      setShootout(results);
      persistShootoutBox([results]);
      setShootoutRanKey(startKey);
    } catch (e: any) {
      setDdError(String(e?.message ?? e));
    } finally {
      setShootoutRunning(false);
      setShootoutProgress(null);
    }
  };

  const openShootoutCombo = (combo: ShootoutResult) => {
    setShootoutActive(combo.key);
    setEvalRanKey(shootoutRanKey);
    setDdResults(combo.results);
    persistDdResults(combo.results);
    setDdSelectedKey(combo.results[0]?.key ?? null);
    // Sync the detection panel so a follow-up single sweep uses this methodology.
    set("det", { ...settings.det, ...combo.overrides });
  };

  const openDeepDive = (row: ScanRow) => {
    if (!row.best) return;
    setTab("deep");
    void runDeepDive(row.ticker, { maType: row.best.maType, period: row.best.period });
  };

  // "Screen this config" (docs §8.2): pin the scan to this MA type/period
  // (detection params are already shared through settings.det), hop to the
  // Universe Scan tab and run it on the current scope — the scan's own
  // "fresh only" toggle is the firing filter.
  const screenDeepConfig = (cfg: ConfigEval) => {
    setSettings((s) => ({ ...s, scanKind: "fixed", fixedType: cfg.maType, fixedPeriod: cfg.period }));
    setTab("scan");
    setAutoRunScan(true);
  };

  const selectedStudy: StudyResult | null = useMemo(() => {
    if (!deepSelected) return null;
    switch (ddSide) {
      case "up": return deepSelected.upStudy;
      case "down": return deepSelected.downStudy;
      case "curvUp": return deepSelected.curvUpStudy;
      case "curvDown": return deepSelected.curvDownStudy;
    }
  }, [deepSelected, ddSide]);

  const histBins = useMemo(
    () => (selectedStudy ? buildHistogram(selectedStudy.distribution[primaryH] ?? [], 24) : []),
    [selectedStudy, primaryH],
  );

  // Event-conditioning study for the selected config (slope sides only).
  // Deep-dive tables: the metric the shown configs were swept on (ConfigEval.metric), not the scan's.
  const ddOn = useMemo(() => ddResults.find((r) => r.metric)?.metric ?? shootout?.find((c) => c.results.some((r) => r.metric))?.results.find((r) => r.metric)?.metric, [ddResults, shootout]);
  const ddCtx = useMemo<MsCtx>(() => ({ h: horizonLabel(freq, primaryH), holdout: settings.holdoutPct > 0, ...(ddOn ? { on: ddOn } : {}) }), [freq, primaryH, settings.holdoutPct, ddOn]);
  const ddConfigCols = useMemo(() => ddConfigColumns(ddCtx), [ddCtx]);
  const cfConfigs = useColumnFilters(ddConfigCols, { persistKey: "ma-slope-configs" });
  const shownDdResults = useMemo(() => cfConfigs.apply(ddResults), [cfConfigs.apply, ddResults]);
  const eventColumns = useMemo<FilterColumn<StudyEvent>[]>(() => [
    { key: "date", type: "date", label: "Date", get: (e) => e.date },
    { key: "slope", type: "num", label: "Slope (bps/bar)", get: (e) => e.triggerValue },
    ...SLOPE_HORIZONS[freq].map((h): FilterColumn<StudyEvent> => ({ key: `fwd${h.bars}`, type: "num", label: msFilterLabel("fwd", { h: h.label }), get: (e) => e.fwd[h.bars] ?? null })),
  ], [freq]);
  const cfEvents = useColumnFilters(eventColumns, { persistKey: "ma-slope-events" });
  // ── Workspace save/restore (same shape as a Template + view state) ──
  const serializeWorkspace = useCallback(() => ({
    settings, primaryH, tab, ddTicker,
    combo: combo.serialize(),
    groupScope: group.serialize(),
    basketId: scope.basketId,
    colFiltersScan: cfScan.filters,
    colFiltersConfigs: cfConfigs.filters,
    colFiltersEvents: cfEvents.filters,
    freshOnly,
    scanSortKey: sort.sortKey,
    scanSortDir: sort.sortDir,
    ddSide,
    ddSelectedKey,
    universePin: universePin.serialize(),
  }), [settings, primaryH, tab, ddTicker, combo.serialize, group.serialize, scope.basketId,
    cfScan.filters, cfConfigs.filters, cfEvents.filters, freshOnly, sort.sortKey, sort.sortDir, ddSide, ddSelectedKey, universePin.serialize]);
  const restoreWorkspace = useCallback((c: any) => {
    if (!c || typeof c !== "object") return;
    if (c.settings && typeof c.settings === "object") {
      const def = defaultSettings();
      const p = c.settings;
      setSettings({
        ...def, ...p,
        det: { ...def.det, ...(p.det ?? {}) },
        autoTypes: Array.isArray(p.autoTypes) ? p.autoTypes.filter((t: any) => MA_TYPES.includes(t)) : def.autoTypes,
        ddTypes: Array.isArray(p.ddTypes) ? p.ddTypes.filter((t: any) => MA_TYPES.includes(t)) : def.ddTypes,
        autoPeriods: Array.isArray(p.autoPeriods) ? p.autoPeriods.filter((n: any) => Number.isFinite(n) && n >= 2) : def.autoPeriods,
        ddPeriods: Array.isArray(p.ddPeriods) ? p.ddPeriods.filter((n: any) => Number.isFinite(n) && n >= 2) : def.ddPeriods,
        scanScope: p.scanScope in SCOPE_LABEL ? p.scanScope : def.scanScope,
      });
    }
    if (c.combo) combo.hydrate(c.combo);
    restoreGroup(c);
    if (typeof c.basketId === "string") scope.setBasketId(c.basketId);
    if (c.tab === "scan" || c.tab === "deep") setTab(c.tab);
    if (typeof c.ddTicker === "string") setDdTicker(c.ddTicker);
    if (c.colFiltersScan !== undefined) cfScan.setAll(c.colFiltersScan);
    if (c.colFiltersConfigs !== undefined) cfConfigs.setAll(c.colFiltersConfigs);
    if (c.colFiltersEvents !== undefined) cfEvents.setAll(c.colFiltersEvents);
    if (typeof c.freshOnly === "boolean") setFreshOnly(c.freshOnly);
    if (typeof c.scanSortKey === "string" && (c.scanSortDir === "asc" || c.scanSortDir === "desc")) sort.setSort(c.scanSortKey, c.scanSortDir);
    if (c.ddSide === "up" || c.ddSide === "down" || c.ddSide === "curvUp" || c.ddSide === "curvDown") setDdSide(c.ddSide);
    if (c.ddSelectedKey === null || typeof c.ddSelectedKey === "string") setDdSelectedKey(c.ddSelectedKey);
    if ("universePin" in c) universePin.hydrate(c.universePin);
    // Deferred so it lands after the freq-change effect resets primaryH to the
    // frequency default (same as the Templates apply). No auto-run here.
    setTimeout(() => { if (Number.isFinite(c.primaryH)) setPrimaryH(c.primaryH); }, 0);
  }, [combo.hydrate, restoreGroup, scope.setBasketId, setDdTicker, cfScan.setAll, cfConfigs.setAll, cfEvents.setAll, sort.setSort, universePin.hydrate]);
  useWorkspaceTab("ma-slope", serializeWorkspace, restoreWorkspace);

  const eventRowsAll = useMemo(() => (selectedStudy ? [...selectedStudy.events].reverse() : []), [selectedStudy]);
  const eventRowsShown = useMemo(() => cfEvents.apply(eventRowsAll), [cfEvents.apply, eventRowsAll]);

  const conditioners = useMemo(() => {
    if (!deepSelected || !deepDataRef.current) return null;
    if (ddSide !== "up" && ddSide !== "down") return null;
    try {
      return analyzeConditioners(deepDataRef.current, deepSelected.params, ddSide, primaryH, settings.holdoutPct / 100);
    } catch {
      return null;
    }
  }, [deepSelected, ddSide, primaryH, settings.holdoutPct]);

  const horizonOptions = SLOPE_HORIZONS[freq];

  return (
    <div className="h-full overflow-y-auto p-4 space-y-3" data-testid="ma-slope-page">
      {/* ── Header ── */}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-base font-semibold flex items-center gap-2">
          <LineChartIcon className="w-4 h-4 text-primary" /> MA Slope Inflections
        </h1>
        <span className="text-[11px] text-muted-foreground">
          Turns in a moving average's slope, backtested for forward predictive edge.
        </span>
        <div className="ml-auto flex items-center gap-2">
          <PagePresets
            storageKey="reit-viz:ma-slope:presets"
            label="Templates"
            testIdPrefix="ma-slope-presets"
            capture={captureTemplate}
            universe={() => (scanScope === "universe" ? universe : [])}
            pin={universePin}
            apply={(c) => {
              if (c?.settings && typeof c.settings === "object") {
                const def = defaultSettings();
                setSettings({ ...def, ...c.settings, det: { ...def.det, ...(c.settings.det ?? {}) } });
              }
              // Universe-narrowing state lives outside PageSettings (in-memory
              // filters, picker/basket storage) — restore it explicitly so a
              // filtered-universe template reproduces its exact ticker pool.
              // Templates saved before these keys existed leave current state alone.
              if (c?.combo) combo.hydrate(c.combo);
              restoreGroup(c);
              if (typeof c?.basketId === "string") scope.setBasketId(c.basketId);
              if (c?.tab === "scan" || c?.tab === "deep") setTab(c.tab);
              if (typeof c?.ddTicker === "string") setDdTicker(c.ddTicker);
              if (c?.colFiltersScan !== undefined) cfScan.setAll(c.colFiltersScan);
              if (c?.colFiltersConfigs !== undefined) cfConfigs.setAll(c.colFiltersConfigs);
              if (c?.colFiltersEvents !== undefined) cfEvents.setAll(c.colFiltersEvents);
              // Deferred a tick so it lands after the freq-change effect resets
              // primaryH to the frequency default — the template's horizon must
              // win, and the auto-run sweep must see it.
              setTimeout(() => {
                if (Number.isFinite(c?.primaryH)) setPrimaryH(c.primaryH);
                const sym = typeof c?.ddTicker === "string" ? c.ddTicker.trim().toUpperCase() : "";
                if (c?.tab === "deep" && sym) setAutoRunSymbol(sym);
                else if (c?.tab === "scan") { autoRunFromTemplate.current = true; setAutoRunScan(true); }
              }, 0);
            }}
          />
          <AlertMeButton
            screenId="ma-slope"
            route="/ma-slope"
            presetKey="reit-viz:ma-slope:presets"
            defaultName={`MA Slope · ${settings.scanKind === "fixed" ? `${settings.fixedType.toUpperCase()} ${settings.fixedPeriod}` : "auto"} · ${freq}`}
            getSpec={buildAlertSpec}
            getConfig={() => ({ ...captureTemplate(), tab: "scan" })}
            testIdPrefix="ma-slope-alert"
          />
          <BasketScopeSelect scope={scope} />
          {scanScope === "universe" && <BasketPriceOnlyNote scope={scope} count={basketExtras.length} />}
          <div className="flex items-center gap-1 text-[10px] text-muted-foreground" data-testid="ma-slope-metric-wrap">
            <Hinted id="ma-slope-metric" span><span>Slope on</span></Hinted>
            <MetricChangeControl
              metric={metricSel}
              onChange={(v) => changeMetric(v.metric)}
              testIdPrefix="ma-slope-metric"
              hideChange
              disabled={scanning || ddRunning || shootoutRunning}
            />
          </div>
          <div className="flex rounded border border-border overflow-hidden">
            {FREQS.map((f) => (
              <button key={f.key} type="button"
                className={`px-2.5 py-1 text-xs disabled:opacity-40 disabled:cursor-not-allowed ${freq === f.key ? "bg-primary/20 text-foreground" : "text-muted-foreground hover:bg-muted/40"}`}
                disabled={onMetric && f.key === "hourly"}
                title={onMetric && f.key === "hourly" ? `Hourly bars are price only; ${metricSel} runs on daily, weekly or monthly bars.` : undefined}
                onClick={() => set("freq", f.key)} data-testid={`freq-${f.key}`}>
                {f.label}
              </button>
            ))}
          </div>
          <div className="flex rounded border border-border overflow-hidden">
            {([["scan", "Universe Scan"], ["deep", "Deep Dive"]] as const).map(([k, label]) => (
              <button key={k} type="button"
                className={`px-2.5 py-1 text-xs ${tab === k ? "bg-primary/20 text-foreground" : "text-muted-foreground hover:bg-muted/40"}`}
                onClick={() => setTab(k)} data-testid={`tab-${k}`}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── Shared config strip ── */}
      <div className="rounded border border-border bg-card p-3 space-y-2">
        <div className="flex flex-wrap items-end gap-3">
          {tab === "scan" && (
            <>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground text-[10px]">Scope</span>
                <select className={selectCls} value={scanScope}
                  onChange={(e) => set("scanScope", e.target.value as ScanScope)} data-testid="scan-scope">
                  {(Object.keys(SCOPE_LABEL) as ScanScope[]).map((s) => (
                    <option key={s} value={s}>{SCOPE_LABEL[s]}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground text-[10px]">Config mode</span>
                <select className={selectCls} value={settings.scanKind}
                  onChange={(e) => set("scanKind", e.target.value as "fixed" | "auto")}>
                  <option value="fixed">Fixed config</option>
                  <option value="auto">Auto (best per ticker)</option>
                </select>
              </label>
              {settings.scanKind === "fixed" ? (
                <>
                  <label className="flex flex-col gap-1 text-xs">
                    <span className="text-muted-foreground text-[10px]">MA type</span>
                    <select className={selectCls} value={settings.fixedType}
                      onChange={(e) => set("fixedType", e.target.value as MaType)} data-testid="fixed-ma-type">
                      {MA_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-xs">
                    <span className="text-muted-foreground text-[10px]">Period</span>
                    <input type="number" min={2} max={400} className={`${inputCls} w-20`} value={settings.fixedPeriod}
                      onChange={(e) => set("fixedPeriod", Math.max(2, Number(e.target.value) || settings.fixedPeriod))} />
                  </label>
                </>
              ) : (
                <div className="flex flex-col gap-1">
                  <span className="text-muted-foreground text-[10px]">
                    Auto grid — {settings.autoTypes.length} types × {settings.autoPeriods.length} periods per ticker
                  </span>
                  <div className="flex items-center gap-2">
                    <TypeChecklist selected={settings.autoTypes} onChange={(t) => set("autoTypes", t)} />
                    <input className={`${inputCls} w-44`} value={settings.autoPeriods.join(",")}
                      title="Comma-separated periods"
                      onChange={(e) => set("autoPeriods",
                        e.target.value.split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n >= 2))} />
                  </div>
                </div>
              )}
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground text-[10px]">Fresh within (bars)</span>
                <input type="number" min={1} max={30} className={`${inputCls} w-16`} value={settings.freshBars}
                  onChange={(e) => set("freshBars", Math.max(1, Number(e.target.value) || settings.freshBars))} />
              </label>
            </>
          )}
          {tab === "deep" && (
            <>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground text-[10px]" title="Any Yahoo symbol (SPY, AAPL, ^TNX) or an A/B ratio pair (PLD/O) — not limited to the workbook">Symbol or A/B pair</span>
                <div className="flex items-center gap-1">
                  <input className={`${inputCls} w-32 uppercase`} value={ddTicker} list="ma-slope-tickers"
                    placeholder="PLD · SPY · PLD/O" data-testid="dd-ticker-input"
                    onChange={(e) => setDdTicker(e.target.value.toUpperCase())}
                    onKeyDown={(e) => { if (e.key === "Enter") void runDeepDive(); }} />
                  <datalist id="ma-slope-tickers">
                    {workbook.map((t) => <option key={t.ticker} value={t.ticker.toUpperCase()} />)}
                  </datalist>
                  <GlobalPickButton testId="dd-ticker-global" onPick={(sym) => setDdTicker(sym)} />
                </div>
              </label>
              <div className="flex flex-col gap-1">
                <span className="text-muted-foreground text-[10px]">
                  Sweep grid — {settings.ddTypes.length} types × {settings.ddPeriods.length} periods
                </span>
                <div className="flex items-center gap-2">
                  <TypeChecklist selected={settings.ddTypes} onChange={(t) => set("ddTypes", t)} />
                  <input className={`${inputCls} w-56`} value={settings.ddPeriods.join(",")}
                    title="Comma-separated periods"
                    onChange={(e) => set("ddPeriods",
                      e.target.value.split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n >= 2))} />
                </div>
              </div>
            </>
          )}
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted-foreground text-[10px]">Primary horizon</span>
            <select className={selectCls} value={primaryH}
              onChange={(e) => setPrimaryH(Number(e.target.value))} data-testid="primary-horizon">
              {horizonOptions.map((h) => <option key={h.bars} value={h.bars}>{h.label}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted-foreground text-[10px]">Min events</span>
            <input type="number" min={3} max={100} className={`${inputCls} w-16`} value={settings.minEvents}
              onChange={(e) => set("minEvents", Math.max(3, Number(e.target.value) || settings.minEvents))} />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted-foreground text-[10px]"
              title="Filter slope events by the long-MA (≈200d SMA) trend regime. Counter-trend keeps up-flips only while the long trend still points down (and down-flips only in uptrends) — the conditioner study's one robust cross-sectional edge. With-trend keeps the opposite for comparison.">
              Trend filter
            </span>
            <select className={selectCls} value={settings.det.trendFilter ?? "off"}
              onChange={(e) => set("det", { ...settings.det, trendFilter: e.target.value as "off" | "counter" | "with" })}
              data-testid="trend-filter">
              <option value="off">Off</option>
              <option value="counter">Counter-trend only</option>
              <option value="with">With-trend only</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted-foreground text-[10px]"
              title="Reserve the last X% of history as an out-of-sample holdout: ranking (side/edge/score) uses only the train window; the OOS column shows whether the edge persisted on unseen data.">
              Holdout
            </span>
            <select className={selectCls} value={settings.holdoutPct}
              onChange={(e) => set("holdoutPct", Number(e.target.value))} data-testid="holdout-select">
              <option value={0}>Off</option>
              <option value={20}>Last 20%</option>
              <option value={30}>Last 30%</option>
              <option value={40}>Last 40%</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted-foreground text-[10px]"
              title="As of: the scan, the deep-dive sweep and the shootout load every series as of this date (daily cut there; weekly/monthly built from that cut, so a period still forming on the date is dropped; hourly bars after it dropped) — what the page showed that day. Empty = latest. Nightly alerts can't take it.">
              As of{settings.asOf && (<button type="button" className="ml-1 hover:text-foreground" onClick={() => set("asOf", "")} title="Back to latest" data-testid="ma-slope-asof-clear">Latest</button>)}
            </span>
            <DateInput className="h-[26px] w-28 text-xs px-1" value={settings.asOf} onChange={(v) => set("asOf", v || "")} data-testid="ma-slope-asof" />
          </label>
          <div className="ml-auto flex items-center gap-2">
            {tab === "scan" ? (
              scanning ? (
                <button type="button" className={btnCls} onClick={() => { scanCancel.current.current = true; }}>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Cancel
                  {scanProgress && <span className="text-muted-foreground">{scanProgress[0]}/{scanProgress[1]}</span>}
                </button>
              ) : (
                <button type="button" className={btnCls} onClick={() => void runScan()}
                  disabled={!targets.length} data-testid="run-scan">
                  <Play className="w-3.5 h-3.5" /> Scan {targets.length} {scanScope === "pairs" || scanScope === "combos" ? "pairs" : "tickers"}
                </button>
              )
            ) : ddRunning ? (
              <button type="button" className={btnCls} onClick={() => { ddCancel.current.current = true; }}>
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Cancel
                {ddProgress && <span className="text-muted-foreground">{ddProgress[0]}/{ddProgress[1]}</span>}
              </button>
            ) : shootoutRunning ? (
              <button type="button" className={btnCls} onClick={() => { ddCancel.current.current = true; }} data-testid="shootout-cancel">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Cancel
                {shootoutProgress && (
                  <span className="text-muted-foreground">
                    {SHOOTOUT_COMBOS[shootoutProgress[0]]?.label} ({shootoutProgress[0] + 1}/{shootoutProgress[1]}) · {shootoutProgress[2]}/{shootoutProgress[3]}
                  </span>
                )}
              </button>
            ) : (
              <>
                <button type="button" className={btnCls} onClick={() => void runDeepDive()}
                  disabled={!ddTicker.trim()} data-testid="run-deep-dive">
                  <Search className="w-3.5 h-3.5" /> Run sweep
                </button>
                <button type="button" className={btnCls} onClick={() => void runShootout()}
                  disabled={!ddTicker.trim()} data-testid="run-shootout"
                  title="Run the full grid once per methodology (3 estimators × 2 normalizations + t-stat gate = 7 combos) and compare their out-of-sample robustness head-to-head.">
                  <Play className="w-3.5 h-3.5" /> Shootout
                </button>
              </>
            )}
          </div>
        </div>
        {tab === "scan" && scanScope === "universe" && (
          <div className="flex flex-col gap-1 text-[11px]" data-testid="ma-slope-universe-filters">
            <GroupScopeControl scope={group} dailySessions={false} />
            {universePin.state && (
              <UniversePinBanner pin={universePin} liveTickers={liveUniverse} available={poolTickers} testIdPrefix="ma-slope-pin" />
            )}
            {universe.length !== group.members.length && (
              <span className="text-[10px] text-muted-foreground font-mono">{universe.length} of {group.members.length} in the basket</span>
            )}
          </div>
        )}
        {tab === "scan" && scanScope === "list" && (
          <div className="flex flex-col gap-1" data-testid="ma-slope-list-input">
            <span className="text-muted-foreground text-[10px]">
              Any Yahoo symbols — space/comma separated (e.g. SPY XLRE ^TNX AAPL); not limited to the workbook
            </span>
            <textarea rows={2} className={`${inputCls} font-mono uppercase`} value={settings.listText}
              placeholder="SPY XLRE IYR AAPL MSFT ..."
              onChange={(e) => set("listText", e.target.value)} />
          </div>
        )}
        {tab === "scan" && scanScope === "pairs" && (
          <div className="flex flex-col gap-1" data-testid="ma-slope-pairs-input">
            <span className="text-muted-foreground text-[10px]">
              A/B ratio pairs, one per token (e.g. PLD/O AVB/EQR SPG/SPY) — slope runs on the ratio; LONG↑ = long A / short B
            </span>
            <textarea rows={2} className={`${inputCls} font-mono uppercase`} value={settings.pairsText}
              placeholder="PLD/O AVB/EQR SPG/SPY ..."
              onChange={(e) => set("pairsText", e.target.value)} />
          </div>
        )}
        {tab === "scan" && scanScope === "combos" && (
          <div className="flex items-center gap-2 flex-wrap text-[11px]" data-testid="ma-slope-combo-picker">
            {combo.ui}
            <span className="text-[10px] text-muted-foreground font-mono">{combo.pairs.length} pairs from the leg set</span>
          </div>
        )}
        <details>
          <summary className="cursor-pointer text-[10px] text-muted-foreground select-none">Detection parameters</summary>
          <div className="pt-2">
            <DetectionControls det={settings.det} onChange={(d) => set("det", d)} />
          </div>
        </details>
      </div>

      {/* ── Universe Scan tab ── */}
      {tab === "scan" && (
        <div className="rounded border border-border bg-card">
          <div className="flex items-center gap-3 px-3 py-2 border-b border-border">
            <span className="text-xs font-semibold">Scan results</span>
            <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <input type="checkbox" checked={freshOnly} onChange={(e) => setFreshOnly(e.target.checked)} />
              <Flame className="w-3 h-3 text-amber-400" /> fresh only
            </label>
            <span className="ml-auto text-[10px] text-muted-foreground">
              {scanRows.length
                ? `${visibleScanRows.length !== scanRows.length ? `${visibleScanRows.length} of ${scanRows.length}` : scanRows.length} rows · ${visibleScanRows.filter((r) => r.fresh).length} fresh`
                : scanning ? "scanning…" : "run a scan"}
            </span>
          </div>
          {scanOn && (
            <div className="px-3 py-1 text-[10px] text-muted-foreground border-b border-border" data-testid="ma-slope-scan-on">
              <span className="text-foreground font-semibold">{slopeOnText(scanOn)}</span>: flips are found on {scanOn}; % up, avg return, edge, t and score are measured on the price.
              {scanOn !== metricSel && <span className="text-amber-400"> These rows are for {scanOn}; scan again for {onMetric ? metricSel : "price"}.</span>}
            </div>
          )}
          {!scanOn && onMetric && scanRows.length > 0 && (
            <div className="px-3 py-1 text-[10px] text-amber-400 border-b border-border" data-testid="ma-slope-scan-stale">These rows are on price; scan again for {metricSel}.</div>
          )}
          {onMetric && (scanScope === "pairs" || scanScope === "combos") && (
            <div className="px-3 py-1 text-[10px] text-amber-400 border-b border-border" data-testid="ma-slope-metric-pairs-note">Pair ratios stay on price: switch the metric to Price to scan pairs.</div>
          )}
          <ColumnFilterBar cf={cfScan} shown={visibleScanRows.length} total={baseScanRows.length} className="px-3 py-1 border-b border-border" />
          <TableWindow count={visibleScanRows.length} rowHeight={27} testId="ma-slope-scan-window">{(w) => (
            <table className="w-full text-[11px] font-mono border-collapse" data-testid="ma-slope-scan-table">
              <thead className="sticky top-0 bg-card z-20 [&_th]:bg-card">
                <tr className="text-muted-foreground text-[10px] border-b border-border">
                  <th className="text-left py-1 px-2"><SortHeader label="Ticker" columnKey="ticker" sort={sort} filter={<ColumnFilterButton cf={cfScan} columnKey="ticker" rows={baseScanRows} />} /></th>
                  <th className="text-left py-1 px-2"><SortHeader label="Config" hint={msHelp("config", msCtx)} columnKey="config" sort={sort} filter={<ColumnFilterButton cf={cfScan} columnKey="config" rows={baseScanRows} />} /></th>
                  <th className="text-left py-1 px-2"><SortHeader label={msHeader("last", msCtx)} hint={msHelp("last", msCtx)} columnKey="last" sort={sort} filter={<ColumnFilterButton cf={cfScan} columnKey="last" rows={baseScanRows} />} /></th>
                  <th className="text-right py-1 px-2"><SortHeader label={msHeader("perYear", msCtx)} hint={msHelp("perYear", msCtx)} columnKey="perYear" sort={sort} filter={<ColumnFilterButton cf={cfScan} columnKey="perYear" rows={baseScanRows} />} align="right" /></th>
                  <th className="text-right py-1 px-2"><SortHeader label={msHeader("n", msCtx)} hint={msHelp("n", msCtx)} columnKey="n" sort={sort} filter={<ColumnFilterButton cf={cfScan} columnKey="n" rows={baseScanRows} />} align="right" /></th>
                  <th className="text-right py-1 px-2"><SortHeader label={msHeader("hit", msCtx)} hint={msHelp("hit", msCtx)} columnKey="hit" sort={sort} filter={<ColumnFilterButton cf={cfScan} columnKey="hit" rows={baseScanRows} />} align="right" /></th>
                  <th className="text-right py-1 px-2"><SortHeader label={msHeader("mean", msCtx)} hint={msHelp("mean", msCtx)} columnKey="mean" sort={sort} filter={<ColumnFilterButton cf={cfScan} columnKey="mean" rows={baseScanRows} />} align="right" /></th>
                  <th className="text-right py-1 px-2"><SortHeader label={msHeader("edge", msCtx)} hint={msHelp("edge", msCtx)} columnKey="edge" sort={sort} filter={<ColumnFilterButton cf={cfScan} columnKey="edge" rows={baseScanRows} />} align="right" /></th>
                  <th className="text-right py-1 px-2"><SortHeader label={msHeader("t", msCtx)} hint={msHelp("t", msCtx)} columnKey="t" sort={sort} filter={<ColumnFilterButton cf={cfScan} columnKey="t" rows={baseScanRows} />} align="right" /></th>
                  <th className="text-right py-1 px-2"><SortHeader label={msHeader("score", msCtx)} hint={msHelp("score", msCtx)} columnKey="score" sort={sort} filter={<ColumnFilterButton cf={cfScan} columnKey="score" rows={baseScanRows} />} align="right" /></th>
                  {settings.holdoutPct > 0 && (
                    <th className="text-right py-1 px-2"><SortHeader label={msHeader("oos", msCtx)} hint={msHelp("oos", msCtx)} columnKey="oos" sort={sort} filter={<ColumnFilterButton cf={cfScan} columnKey="oos" rows={baseScanRows} />} align="right" /></th>
                  )}
                  <th className="text-right py-1 px-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {baseScanRows.length === 0 && (
                  <tr><td colSpan={settings.holdoutPct > 0 ? 12 : 11} className="py-2 px-2 text-muted-foreground" data-testid="ma-slope-scan-empty">
                    {scanning ? "Scanning…"
                      : scanRows.length > 0 ? "No fresh inflections in this scan — untick “fresh only” to see every name."
                      : "No scan run yet — pick a scope above and press Scan."}
                  </td></tr>
                )}
                {visibleScanRows.length === 0 && baseScanRows.length > 0 && (
                  <tr><td colSpan={settings.holdoutPct > 0 ? 12 : 11} className="py-2 px-2 text-muted-foreground" data-testid="ma-slope-scan-cf-empty">No rows match the column filters.</td></tr>
                )}
                <SpacerRow height={w.padTop} colSpan={settings.holdoutPct > 0 ? 12 : 11} />
                {visibleScanRows.slice(w.start, w.end).map((r) => {
                  const b = r.best;
                  const s = b ? tradeSideStats(b, primaryH) : undefined;
                  const expanded = expandedRow === r.ticker;
                  return (
                    <Fragment key={r.ticker}>
                      <tr className={`border-b border-border/40 cursor-pointer ${r.fresh ? "bg-amber-500/5 hover:bg-amber-500/10" : "hover:bg-muted/30"}`}
                        onClick={() => setExpandedRow(expanded ? null : r.ticker)}>
                        <td className="py-1 px-2 font-semibold whitespace-nowrap">
                          <span className="inline-flex items-center gap-1">
                            {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                            {r.ticker}
                            <OpenInChartsButton ticker={r.ticker} source="MA Slope" className="ml-1"
                              testId={`ma-slope-open-charts-${r.ticker}`} />
                            {r.fresh && <Flame className="w-3 h-3 text-amber-400" />}
                          </span>
                        </td>
                        {r.status !== "ok" || !b ? (
                          <td colSpan={settings.holdoutPct > 0 ? 10 : 9} className="py-1 px-2 text-muted-foreground">
                            {r.reason ?? (r.status === "no-hourly" ? "no usable hourly data (need ≥250 bars)" : "no price data")}
                          </td>
                        ) : (
                          <>
                            <td className="py-1 px-2">
                              {configLabel(b.params)}
                              <span className={`ml-1 text-[9px] ${b.side === "up" ? "text-chart-2" : "text-destructive"}`}>
                                {b.side === "up" ? "LONG↑" : "SHORT↓"}
                              </span>
                              {b.insufficient && <span className="ml-1 text-[9px] text-muted-foreground">(n&lt;{settings.minEvents})</span>}
                            </td>
                            <td className="py-1 px-2">
                              {b.lastEvent ? (
                                <span className="inline-flex items-center gap-1.5">
                                  <DirBadge direction={b.lastEvent.direction} kind={b.lastEvent.kind} />
                                  <span className="text-muted-foreground">{b.lastEvent.dailyDate}</span>
                                  <span className="text-[9px] text-muted-foreground">({b.barsSinceLast}b ago)</span>
                                </span>
                              ) : <span className="text-muted-foreground">—</span>}
                            </td>
                            <td className="py-1 px-2 text-right text-muted-foreground">{b.eventsPerYear.toFixed(1)}</td>
                            <td className="py-1 px-2 text-right">{s ? s.n : "—"}</td>
                            <td className="py-1 px-2 text-right">{fmtPUp(s)}</td>
                            <td className={`py-1 px-2 text-right ${edgeClass(s?.mean ?? NaN)}`}>{s && Number.isFinite(s.mean) ? pctFmt(s.mean) : "—"}</td>
                            <td className={`py-1 px-2 text-right font-semibold ${edgeClass(b.edge)}`}>
                              {Number.isFinite(b.edge) ? `${b.edge > 0 ? "+" : ""}${b.edge.toFixed(2)}pp` : "—"}
                            </td>
                            <td className="py-1 px-2 text-right">{fmtT(b.tStat)}</td>
                            <td className="py-1 px-2 text-right font-semibold">{Number.isFinite(b.score) ? b.score.toFixed(2) : "—"}</td>
                            {settings.holdoutPct > 0 && (
                              <td className="py-1 px-2 text-right"><OosCell holdout={b.holdout} /></td>
                            )}
                          </>
                        )}
                        <td className="py-1 px-2 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          {b && (
                            <>
                              <button type="button" className={`${miniBtnCls} mr-2`}
                                data-testid={`plot-on-charts-row-${r.ticker}`}
                                disabled={r.ticker.includes("/") || !!b.metric || freq === "hourly"}
                                title={freq === "hourly" ? HOURLY_PLOT_TITLE : b.metric ? metricPlotTitle(b.metric) : r.ticker.includes("/") ? PAIR_PLOT_TITLE : PLOT_TITLE}
                                onClick={() => plotOnCharts(r.ticker, b, ["slope"])}>
                                <LineChartIcon className="w-3 h-3" /> Plot
                              </button>
                              <button type="button" className="text-primary hover:underline mr-2"
                                onClick={() => sendToCharts(r.ticker, b, ["slope"])}>Chart</button>
                              <button type="button" className="text-primary hover:underline" onClick={() => openDeepDive(r)}>Deep-dive</button>
                            </>
                          )}
                        </td>
                      </tr>
                      {expanded && b && (
                        <tr className="border-b border-border/40 bg-muted/10">
                          <td colSpan={settings.holdoutPct > 0 ? 12 : 11} className="py-2 px-6">
                            <div className="flex flex-wrap gap-8">
                              <div>
                                <div className="text-[10px] text-muted-foreground mb-1">▲ Up inflections ({b.nUp})</div>
                                <HorizonTable study={b.upStudy} freq={freq} />
                              </div>
                              <div>
                                <div className="text-[10px] text-muted-foreground mb-1">▼ Down inflections ({b.nDown})</div>
                                <HorizonTable study={b.downStudy} freq={freq} />
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
                <SpacerRow height={w.padBottom} colSpan={settings.holdoutPct > 0 ? 12 : 11} />
              </tbody>
            </table>
          )}</TableWindow>
          <div className="px-3 py-1">
            <SkippedNames skipped={noDataNames} label="No usable prices" testId="ma-slope-skipped" />
          </div>
        </div>
      )}

      {/* ── Deep Dive tab ── */}
      {tab === "deep" && (
        <div className="space-y-3">
          {ddError && <div className="text-xs text-destructive px-1">{ddError}</div>}
          {shootout && (
            <div className="rounded border border-border bg-card overflow-hidden" data-testid="shootout-table">
              <div className="px-3 py-2 border-b border-border flex items-center gap-2">
                <span className="text-xs font-semibold">Methodology shootout · {ddTicker} · {freq}</span>
                <span className="text-[10px] text-muted-foreground">
                  full grid per combo — pick a row to inspect its ranked configs below
                </span>
              </div>
              <table className="w-full text-[11px] font-mono border-collapse">
                <thead>
                  <tr className="text-muted-foreground text-[10px] border-b border-border">
                    <th className="text-left py-1 px-2">Methodology</th>
                    {(["ranked", "verdicts", "rate", "medEdge", "best", "bestOos"] as const).map((k) => (
                      <th key={k} className={`${k === "best" ? "text-left" : "text-right"} py-1 px-2 align-bottom font-normal`}>
                        <ColHead col={`so-${k}`} label={msHeader(`so.${k}`, ddCtx)} hint={msHelp(`so.${k}`, ddCtx)} align={k === "best" ? "left" : "right"} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shootout.map((c) => {
                    const s = c.summary;
                    const called = s.oosConfirmed + s.oosRejected;
                    const rate = called > 0 ? (s.oosConfirmed / called) * 100 : NaN;
                    return (
                      <tr key={c.key}
                        className={`border-b border-border/40 cursor-pointer ${shootoutActive === c.key ? "bg-primary/10" : "hover:bg-muted/30"}`}
                        onClick={() => openShootoutCombo(c)} data-testid={`shootout-row-${c.key}`}>
                        <td className="py-1 px-2 font-semibold">{c.label}</td>
                        <td className="py-1 px-2 text-right">{s.ranked}</td>
                        <td className="py-1 px-2 text-right">
                          <span className="text-chart-2">{s.oosConfirmed}</span>
                          {" / "}
                          <span className="text-destructive">{s.oosRejected}</span>
                          {s.oosUncalled > 0 && <span className="text-muted-foreground text-[9px]"> (+{s.oosUncalled} n/a)</span>}
                        </td>
                        <td className={`py-1 px-2 text-right font-semibold ${Number.isFinite(rate) ? (rate >= 55 ? "text-chart-2" : rate <= 45 ? "text-destructive" : "") : ""}`}>
                          {Number.isFinite(rate) ? `${rate.toFixed(0)}%` : "—"}
                        </td>
                        <td className={`py-1 px-2 text-right ${edgeClass(s.medianHoEdge)}`}>
                          {Number.isFinite(s.medianHoEdge) ? `${s.medianHoEdge > 0 ? "+" : ""}${s.medianHoEdge.toFixed(2)}pp` : "—"}
                        </td>
                        <td className="py-1 px-2">
                          {s.best ? `${configLabel(s.best.params)} ${s.best.side === "up" ? "↑" : "↓"} ${Number.isFinite(s.best.edge) ? (s.best.edge > 0 ? "+" : "") + s.best.edge.toFixed(2) + "pp" : ""}` : "—"}
                        </td>
                        <td className="py-1 px-2 text-right"><OosCell holdout={s.best?.holdout ?? null} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="px-3 py-1.5 text-[10px] text-muted-foreground border-t border-border/40">
                % held on holdout ≈ how often a methodology's in-sample edges survive unseen data — prefer the methodology, not the single
                best cell (7 × {ddResults.length || "n"} configs is a lot of chances to be lucky). Selecting a row also sets the
                Detection parameters to that methodology.
              </div>
            </div>
          )}
          {ddResults.length > 0 && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
              {/* Ranked config grid */}
              <div className="rounded border border-border bg-card overflow-hidden">
                <div className="px-3 py-2 border-b border-border text-xs font-semibold">
                  {ddTicker} · {shownDdResults.length !== ddResults.length ? `${shownDdResults.length} of ${ddResults.length}` : ddResults.length} configs ranked · {freq}
                  {shootoutActive && (
                    <span className="ml-2 text-[10px] font-normal text-muted-foreground">
                      ({SHOOTOUT_COMBOS.find((c) => c.key === shootoutActive)?.label})
                    </span>
                  )}
                </div>
                {ddOn && (
                  <div className="px-3 py-1 text-[10px] text-muted-foreground border-b border-border" data-testid="ma-slope-deep-on">
                    <span className="text-foreground font-semibold">{slopeOnText(ddOn)}</span>{ddOn !== metricSel && <span className="text-amber-400"> · these configs are for {ddOn}; run again for {onMetric ? metricSel : "price"}</span>}
                  </div>
                )}
                <ColumnFilterBar cf={cfConfigs} shown={shownDdResults.length} total={ddResults.length} className="px-3 py-1 border-b border-border" />
                <div className="overflow-y-auto max-h-[540px]">
                  <table className="w-full text-[11px] font-mono border-collapse" data-testid="dd-config-table">
                    <thead className="sticky top-0 bg-card z-20 [&_th]:bg-card">
                      <tr className="text-muted-foreground text-[10px] border-b border-border">
                        <th className="text-left py-1 px-2 align-bottom"><ColHead col="config" label={msHeader("config", ddCtx)} hint={msHelp("config", ddCtx)} align="left" filter={<ColumnFilterButton cf={cfConfigs} columnKey="config" rows={ddResults} />} /></th>
                        <th className="text-right py-1 px-2 align-bottom"><ColHead col="nUp" label={msHeader("nUp", ddCtx)} hint={msHelp("nUp", ddCtx)} align="right" filter={<ColumnFilterButton cf={cfConfigs} columnKey="nUp" rows={ddResults} />} /></th>
                        <th className="text-right py-1 px-2 align-bottom"><ColHead col="nDown" label={msHeader("nDown", ddCtx)} hint={msHelp("nDown", ddCtx)} align="right" filter={<ColumnFilterButton cf={cfConfigs} columnKey="nDown" rows={ddResults} />} /></th>
                        <th className="text-right py-1 px-2 align-bottom"><ColHead col="perYear" label={msHeader("perYear", ddCtx)} hint={msHelp("perYear", ddCtx)} align="right" filter={<ColumnFilterButton cf={cfConfigs} columnKey="perYear" rows={ddResults} />} /></th>
                        <th className="text-left py-1 px-2 align-bottom"><ColHead col="side" label={msHeader("side", ddCtx)} hint={msHelp("side", ddCtx)} align="left" filter={<ColumnFilterButton cf={cfConfigs} columnKey="side" rows={ddResults} />} /></th>
                        <th className="text-right py-1 px-2 align-bottom"><ColHead col="edge" label={msHeader("edge", ddCtx)} hint={msHelp("edge", ddCtx)} align="right" filter={<ColumnFilterButton cf={cfConfigs} columnKey="edge" rows={ddResults} />} /></th>
                        <th className="text-right py-1 px-2 align-bottom"><ColHead col="t" label={msHeader("t", ddCtx)} hint={msHelp("t", ddCtx)} align="right" filter={<ColumnFilterButton cf={cfConfigs} columnKey="t" rows={ddResults} />} /></th>
                        <th className="text-right py-1 px-2 align-bottom"><ColHead col="score" label={msHeader("score", ddCtx)} hint={msHelp("score", ddCtx)} align="right" filter={<ColumnFilterButton cf={cfConfigs} columnKey="score" rows={ddResults} />} /></th>
                        {settings.holdoutPct > 0 && (
                          <th className="text-right py-1 px-2 align-bottom"><ColHead col="oos" label={msHeader("oos", ddCtx)} hint={msHelp("oos", ddCtx)} align="right" filter={<ColumnFilterButton cf={cfConfigs} columnKey="oos" rows={ddResults} />} /></th>
                        )}
                        <th className="text-left py-1 px-2 align-bottom"><ColHead col="last" label={msHeader("last", ddCtx)} hint={msHelp("last", ddCtx)} align="left" filter={<ColumnFilterButton cf={cfConfigs} columnKey="last" rows={ddResults} />} /></th>
                      </tr>
                    </thead>
                    <tbody>
                      {shownDdResults.length === 0 && (
                        <tr><td colSpan={settings.holdoutPct > 0 ? 10 : 9} className="py-2 px-2 text-muted-foreground" data-testid="dd-config-cf-empty">No rows match the column filters.</td></tr>
                      )}
                      {shownDdResults.map((r) => {
                        const sel = deepSelected?.key === r.key;
                        return (
                          <tr key={r.key}
                            className={`border-b border-border/40 cursor-pointer ${sel ? "bg-primary/10" : "hover:bg-muted/30"} ${r.insufficient ? "opacity-40" : ""}`}
                            onClick={() => setDdSelectedKey(r.key)}>
                            <td className="py-1 px-2 font-semibold">{configLabel(r.params)}</td>
                            <td className="py-1 px-2 text-right">{r.nUp}</td>
                            <td className="py-1 px-2 text-right">{r.nDown}</td>
                            <td className="py-1 px-2 text-right text-muted-foreground">{r.eventsPerYear.toFixed(1)}</td>
                            <td className={`py-1 px-2 ${r.side === "up" ? "text-chart-2" : "text-destructive"}`}>{r.side === "up" ? "LONG↑" : "SHORT↓"}</td>
                            <td className={`py-1 px-2 text-right font-semibold ${edgeClass(r.edge)}`}>
                              {Number.isFinite(r.edge) ? `${r.edge > 0 ? "+" : ""}${r.edge.toFixed(2)}pp` : "—"}
                            </td>
                            <td className="py-1 px-2 text-right">{fmtT(r.tStat)}</td>
                            <td className="py-1 px-2 text-right font-semibold">{Number.isFinite(r.score) ? r.score.toFixed(2) : "—"}</td>
                            {settings.holdoutPct > 0 && (
                              <td className="py-1 px-2 text-right"><OosCell holdout={r.holdout} /></td>
                            )}
                            <td className="py-1 px-2 text-muted-foreground whitespace-nowrap">
                              {r.lastEvent ? `${r.lastEvent.direction === "up" ? "▲" : "▼"} ${r.lastEvent.dailyDate} (${r.barsSinceLast}b)` : "—"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Selected config detail */}
              {deepSelected && selectedStudy && (
                <div className="space-y-3">
                  <div className="rounded border border-border bg-card p-3 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold">{ddTicker} · {configLabel(deepSelected.params)} · {freq}</span>
                      <div className="flex rounded border border-border overflow-hidden text-[10px]">
                        {([["up", `▲ Slope up (${deepSelected.nUp})`], ["down", `▼ Slope down (${deepSelected.nDown})`],
                          ...(deepSelected.curvUpStudy ? [["curvUp", `▲ Curv (${deepSelected.curvUpStudy.events.length})`] as const] : []),
                          ...(deepSelected.curvDownStudy ? [["curvDown", `▼ Curv (${deepSelected.curvDownStudy.events.length})`] as const] : []),
                        ] as Array<[typeof ddSide, string]>).map(([k, label]) => (
                          <button key={k} type="button"
                            className={`px-2 py-1 ${ddSide === k ? "bg-primary/20 text-foreground" : "text-muted-foreground hover:bg-muted/40"}`}
                            onClick={() => setDdSide(k)}>
                            {label}
                          </button>
                        ))}
                      </div>
                      <button type="button" className={`${btnCls} ml-auto`} data-testid="dd-send-to-charts"
                        disabled={evalPlotStale} title={evalPlotStale ? EVAL_STALE_TITLE : undefined}
                        onClick={() => !evalPlotStale && sendToCharts(ddTicker, deepSelected, ddSide.startsWith("curv") ? ["curvature"] : ["slope"])}>
                        <LineChartIcon className="w-3.5 h-3.5" /> Send to Charts
                      </button>
                      <button type="button" className={miniBtnCls} data-testid="plot-on-charts-eval"
                        disabled={ddTicker.includes("/") || evalPlotStale || !!deepSelected.metric || freq === "hourly"}
                        title={freq === "hourly" ? HOURLY_PLOT_TITLE : deepSelected.metric ? metricPlotTitle(deepSelected.metric) : ddTicker.includes("/") ? PAIR_PLOT_TITLE : evalPlotStale ? EVAL_STALE_TITLE : PLOT_TITLE}
                        onClick={() => !evalPlotStale && plotOnCharts(ddTicker, deepSelected, ddSide.startsWith("curv") ? ["curvature"] : ["slope"])}>
                        <LineChartIcon className="w-3 h-3" /> Plot
                      </button>
                      <button type="button" className={miniBtnCls} data-testid="screen-config-deep"
                        disabled={scanning || !targets.length}
                        title={!targets.length ? "No scan targets — pick a scope on the Universe Scan tab first" : SCREEN_TITLE}
                        onClick={() => screenDeepConfig(deepSelected)}>
                        <Filter className="w-3 h-3" /> Screen this config
                      </button>
                      <button type="button" className={miniBtnCls} data-testid="dd-send-macross"
                        disabled={!crossFreqOf(freq) || evalPlotStale}
                        title={!crossFreqOf(freq) ? "MA Cross has no hourly frequency" : evalPlotStale ? EVAL_STALE_TITLE
                          : `Open MA Cross Evaluate with ${configLabel(deepSelected.params)}, slope lookback ${deepSelected.params.slopeLookback} (${ddSide === "down" || ddSide === "curvDown" ? "short" : "long"}): a plain slope flip, without this page's hysteresis gate${deepSelected.metric ? `. MA Cross evaluates the slope of the PRICE MA; it can't take ${deepSelected.metric} yet` : ""}`}
                        onClick={() => sendToMaCross(deepSelected, ddSide)}>
                        <ArrowRightLeft className="w-3 h-3" /> Evaluate in MA Cross
                      </button>
                    </div>
                    {deepSelected.holdout && (
                      <div className="text-[10px] text-muted-foreground">
                        Ranked on the train window ({deepSelected.holdout.trainN} events before {deepSelected.holdout.splitDate}) ·
                        holdout since then: <OosCell holdout={deepSelected.holdout} />
                        <span className="ml-1">— tables below use the full sample.</span>
                      </div>
                    )}
                    <HorizonTable study={selectedStudy} freq={freq} />
                  </div>

                  <div className="rounded border border-border bg-card p-3">
                    <div className="text-[10px] text-muted-foreground mb-1">
                      Average cumulative return path after event (bar 0 = event) · n = {selectedStudy.events.length}
                    </div>
                    <div className="h-52">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={selectedStudy.avgPath} margin={{ top: 8, right: 16, bottom: 8, left: 8 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                          <XAxis dataKey="day" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                            label={{ value: `${freq} bars after event`, position: "insideBottom", offset: -4, style: { fontSize: 10, fill: "hsl(var(--muted-foreground))" } }} />
                          <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} tickFormatter={(v: number) => `${v.toFixed(1)}%`} />
                          <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", fontSize: 11 }}
                            formatter={(v: any) => [`${Number(v).toFixed(3)}%`, "Avg cum ret"]}
                            labelFormatter={(v: any) => `Bar ${v}`} />
                          <ReferenceLine y={0} stroke="hsl(var(--muted-foreground))" strokeDasharray="3 3" />
                          <Line type="monotone" dataKey="cumret" stroke="hsl(var(--chart-1))" strokeWidth={2} dot={false} />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  {histBins.length > 0 && (
                    <div className="rounded border border-border bg-card p-3">
                      <div className="text-[10px] text-muted-foreground mb-1">
                        Forward return distribution @ {horizonLabel(freq, primaryH)}
                      </div>
                      <div className="h-36">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={histBins} margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
                            <XAxis dataKey="bucket" tick={{ fontSize: 9, fill: "hsl(var(--muted-foreground))" }}
                              interval={Math.max(1, Math.floor(histBins.length / 6))} />
                            <YAxis tick={{ fontSize: 9, fill: "hsl(var(--muted-foreground))" }} width={24} />
                            <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", fontSize: 11 }}
                              formatter={(v: any) => [v, "Count"]}
                              labelFormatter={(label: any, payload: any) => {
                                const item = payload?.[0]?.payload;
                                return item ? `${item.lo.toFixed(2)}% to ${item.hi.toFixed(2)}%` : label;
                              }} />
                            <ReferenceLine x={histBins.find((bn) => bn.lo <= 0 && bn.hi >= 0)?.bucket ?? "0"} stroke="hsl(var(--muted-foreground))" />
                            <Bar dataKey="count" fill="hsl(var(--chart-2))" />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}

                  {conditioners && conditioners.rows.length > 0 && (
                    <div className="rounded border border-border bg-card overflow-hidden" data-testid="conditioners-card">
                      <div className="px-3 py-2 border-b border-border">
                        <span className="text-[10px] text-muted-foreground">
                          Conditioners — what else was true when {conditioners.side === "up" ? "▲ up" : "▼ down"} events worked
                          ({conditioners.nTrain} train / {conditioners.nHoldout} holdout events @ {horizonLabel(freq, primaryH)})
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-[10px] font-mono border-collapse">
                          <thead>
                            <tr className="text-muted-foreground border-b border-border">
                              {(["cond", "with", "without", "upliftMean", "upliftHit", "oos", "holds"] as const).map((k) => (
                                <th key={k} className={`${k === "cond" ? "text-left" : k === "holds" ? "text-center" : "text-right"} py-1 px-3 align-bottom font-normal`}>
                                  <ColHead col={`cd-${k}`} label={msHeader(`cd.${k}`, ddCtx)} hint={msHelp(`cd.${k}`, ddCtx)} align={k === "cond" ? "left" : k === "holds" ? "center" : "right"} />
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {conditioners.rows.map((r) => {
                              const fmtSplit = (s: { n: number; hit: number; mean: number }) =>
                                s.n > 0 ? `${s.n} · ${Number.isFinite(s.hit) ? (s.hit * 100).toFixed(0) : "—"}% · ${Number.isFinite(s.mean) ? (s.mean > 0 ? "+" : "") + s.mean.toFixed(2) + "%" : "—"}` : "—";
                              return (
                                <tr key={r.id} className="border-b border-border/40">
                                  <td className="py-1 px-3">{r.label}</td>
                                  <td className="py-1 px-3 text-right whitespace-nowrap">{fmtSplit(r.train.on)}</td>
                                  <td className="py-1 px-3 text-right whitespace-nowrap text-muted-foreground">{fmtSplit(r.train.off)}</td>
                                  <td className={`py-1 px-3 text-right font-semibold ${edgeClass(r.upliftMean)}`}>
                                    {Number.isFinite(r.upliftMean) ? `${r.upliftMean > 0 ? "+" : ""}${r.upliftMean.toFixed(2)}pp` : "—"}
                                  </td>
                                  <td className={`py-1 px-3 text-right ${edgeClass(r.upliftHit)}`}>
                                    {Number.isFinite(r.upliftHit) ? `${r.upliftHit > 0 ? "+" : ""}${r.upliftHit.toFixed(0)}pp` : "—"}
                                  </td>
                                  <td className={`py-1 px-3 text-right ${edgeClass(r.oosUplift ?? NaN)}`}>
                                    {r.oosUplift !== null ? `${r.oosUplift > 0 ? "+" : ""}${r.oosUplift.toFixed(2)}pp` : "—"}
                                  </td>
                                  <td className="py-1 px-3 text-center">
                                    {r.confirmed === true ? <span className="text-chart-2">✓</span> : r.confirmed === false ? <span className="text-destructive">✗</span> : <span className="text-muted-foreground">—</span>}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      <div className="px-3 py-1.5 text-[9px] text-muted-foreground border-t border-border/40">
                        Right sign / avg are signed for the side (down events count as right when the stock falls). ✓ = the avg uplift
                        kept its sign on holdout events; splits thinner than 5 train / 3 holdout events aren't called. A positive
                        Δ with ✓ means taking only condition-true events historically raised the edge.
                      </div>
                    </div>
                  )}

                  <div className="rounded border border-border bg-card overflow-hidden">
                    <div className="px-3 py-2 border-b border-border text-[10px] text-muted-foreground">
                      Event log ({eventRowsShown.length !== eventRowsAll.length ? `${eventRowsShown.length} of ${eventRowsAll.length}` : eventRowsAll.length})
                    </div>
                    <ColumnFilterBar cf={cfEvents} shown={eventRowsShown.length} total={eventRowsAll.length} className="px-3 py-1 border-b border-border" />
                    <div className="overflow-y-auto max-h-56">
                      <table className="w-full text-[10px] font-mono border-collapse">
                        <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                          <tr className="text-muted-foreground border-b border-border">
                            <th className="text-left py-1 px-3"><span className="inline-flex items-center gap-0.5">Date<ColumnFilterButton cf={cfEvents} columnKey="date" rows={eventRowsAll} /></span></th>
                            <th className="text-right py-1 px-3"><span className="inline-flex items-center gap-0.5">Slope (bps/bar)<ColumnFilterButton cf={cfEvents} columnKey="slope" rows={eventRowsAll} /></span></th>
                            {SLOPE_HORIZONS[freq].map((h) => (
                              <th key={h.bars} className="text-right py-1 px-3 align-bottom"><ColHead col={`fwd${h.bars}`} label={msHeader("fwd", { h: h.label })} hint={msHelp("fwd", { h: h.label })} align="right" filter={<ColumnFilterButton cf={cfEvents} columnKey={`fwd${h.bars}`} rows={eventRowsAll} />} /></th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {eventRowsShown.length === 0 && eventRowsAll.length > 0 && (
                            <tr><td colSpan={2 + SLOPE_HORIZONS[freq].length} className="py-1 px-3 text-muted-foreground" data-testid="dd-events-cf-empty">No rows match the column filters.</td></tr>
                          )}
                          {eventRowsShown.map((ev) => (
                            <tr key={ev.dateIdx} className="border-b border-border/40">
                              <td className="py-0.5 px-3">{ev.date}</td>
                              <td className={`py-0.5 px-3 text-right ${ev.triggerValue >= 0 ? "text-chart-2" : "text-destructive"}`}>
                                {ev.triggerValue.toFixed(2)}
                              </td>
                              {SLOPE_HORIZONS[freq].map((h) => (
                                <td key={h.bars} className={`py-0.5 px-3 text-right ${edgeClass(ev.fwd[h.bars] ?? NaN)}`}>
                                  {pctFmt(ev.fwd[h.bars])}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
          {!ddResults.length && !ddRunning && !ddError && (
            <div className="text-xs text-muted-foreground px-1">
              Enter a ticker and run the sweep to rank all MA type × period configs by the forward
              predictive edge of their slope inflections.
            </div>
          )}
        </div>
      )}

      {/* ── Footnotes ── */}
      <div className="text-[10px] text-muted-foreground leading-relaxed space-y-0.5">
        <div>
          Slope = diff / OLS regression / Kalman trend of the MA, normalized by MA level (bps/bar) or ATR (% of ATR/bar).
          An inflection fires when the signal escapes a dead zone: ±k·MAD of its trailing distribution (hysteresis; k = 0
          reduces to a raw sign flip) or ±t on the regression slope's t-statistic (significance gate). Curvature events flip
          on the slope's second difference (earlier, noisier). Edge = event mean − unconditional baseline at the primary
          horizon; Score shrinks the edge by √(min(n,40)/40).
        </div>
        <div>
          Weekly/monthly bars only count once the period has closed (no lookahead); hourly uses raw (unadjusted) closes — small
          ex-div bias on multi-week horizons. A/B pair symbols run the slope on the adjusted-close ratio (LONG↑ = long
          A / short B; ratios move roughly half as much as outright prices, so expect smaller edges). A grid of {MA_TYPES.length}×{DEFAULT_PERIODS.length} configs will produce
          a handful of spuriously significant rows by chance — with the holdout split on, ranking sees only the train
          window and the OOS column shows whether the edge persisted on unseen data (✓/✗); an edge that flips sign
          out-of-sample was probably noise.
        </div>
      </div>
    </div>
  );
}
