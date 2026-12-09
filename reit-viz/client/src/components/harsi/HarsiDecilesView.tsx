// HARSI Optimizer › "MTF Deciles": weekly HARSI RSI decile × daily HARSI RSI
// decile → forward returns, as two 10 × 10 heatmaps side by side (own-history
// deciles and fixed RSI levels), with marginals, today's position of every
// name, and a cell drill-down. Engine: lib/harsiDeciles (in a worker).
// docs/harsi-decile-plan.md P1.
import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Loader2, Play, X } from "lucide-react";
import { normalizeDecilesCfg, type DecilesCfg } from "@/lib/harsiDecilesCfg";
import { useGroupScope } from "@/lib/useGroupScope";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { scopeSymbolOf, type SavedScope } from "@/lib/scopeResolve";
import type { ScopeRow } from "@/lib/groupScope";
import { useBaskets } from "@/lib/useBaskets";
import { listedBaskets } from "@/lib/autoBaskets";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import {
  AXES_NAMES, DECILE_AXES, DECILE_HORIZONS, HARSI_DECILE_DEFAULTS, MIN_BLOCKS, PULLBACK_FRESH_BARS, PULLBACK_LABEL, PULLBACK_RSI_LENGTH, trainTestCheck, todayCells,
  type CellStat, type DecileAxes, type DecileMode, type DecileResult, type DecileSplit, type DecileTickerInput,
} from "@/lib/harsiDeciles";
import { useTableSort } from "@/lib/useTableSort";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { ColHead } from "@/components/ColHead";
import { catalogIndex, headerOf, helpOf, type ColumnDef } from "@/lib/columns/types";
import { G, GH } from "@/lib/columns/glossary";
import { AlertMeButton } from "@/components/AlertMeButton";
import { HARSI_DECILES_ALERT_KIND, HARSI_DECILES_ALERT_ROUTE, buildHarsiDecilesAlertSpec, harsiDecilesAlertLabel, normalizeHarsiDecilesAlert } from "@/lib/harsiDecilesAlert";
import MetricPicker from "@/components/MetricPicker";
import { Hinted } from "@/components/Hinted";
import { getMetricSeriesForTickers } from "@/lib/dataService";
import { splitOntoPrice } from "@/lib/signalSeries";
import { metricPointsUpTo } from "@/lib/metricOnPrice";
import { densityGate } from "@shared/metricDensity";
import { ValuationAsOfChip } from "@/components/ValuationAsOf";

type Metric = "excess" | "shrunk" | "mean" | "median" | "hit" | "n";
/** Hover hint for the "signal on" picker (docs/metric-expansion-partial-plan.md P6). */
const SIGNAL_METRIC_HINT = {
  does: "What the weekly and daily HARSI RSIs are computed on: Price (default) or a metric such as P/FFO FY2, a yield or short interest. Forward returns always stay on the stock's price.",
  read: "The metric is carried onto trading days as of its own date (no lookahead), with high = low = close since a metric has no intrabar range. Re-run to apply; switching clears the grid.",
  note: "The daily grid needs a series that changes daily: monthly or quarterly metrics are refused, and names without enough metric history are skipped (counted under the controls).",
};
const SPLIT_LABEL: Record<DecileSplit, string> = { all: "All", train: "Train", test: "Test" };
/** Significance marks from the BH q-value. */
const sigMark = (c: CellStat) => (c.q < 0.05 ? "••" : c.q < 0.1 ? "•" : "");
const MODE_LABEL: Record<DecileMode, string> = { own: "Own-history deciles", fixed: "Fixed RSI levels", xs: "Vs peers that day" };
const MODE_HINT: Record<DecileMode, string> = {
  own: "Each name's RSI ranked against its OWN past values (expanding window, ≥1y of history): D10 = top 10% for that stock.",
  fixed: "Raw HARSI RSI level: D1 = 0–10, D2 = 10–20, … D10 = 90–100. Comparable across names; outer cells are thin.",
  xs: "Each name's RSI ranked against every name of the run on the SAME day (≥10 names): D10 = highest RSI in the group that day — relative, not absolute.",
};
// Column catalog (docs/plain-english-headers-plan.md §E15): header text + hover
// definitions for the heatmap edges, the Today table and the train → test table.
// Display only — nothing here is persisted; the CSVs keep their own headers.
type AxNames = (typeof AXES_NAMES)[DecileAxes];
interface HdCtx { h: string; entries: boolean; ax: AxNames }
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "last completed week" / "last completed month" for a coarse axis word. */
const doneWord = (w: string) => (w === "monthly" ? "last completed month" : w === "weekly" ? "last completed week" : "");
const sampleWord = (c: HdCtx) => (c.entries ? "entry days (name-days on which a name moved into the cell)" : "name-days (one per name per day in the cell)");
const HD_DEFS: ColumnDef<HdCtx>[] = [
  { key: "grid.corner", header: (c) => `${cap(c.ax.row)} RSI (rows) × ${cap(c.ax.col)} RSI (columns)`,
    help: (c) => ({ does: `Each cell = the chosen statistic of the ${c.h} forward return over days when the ${c.ax.row} HARSI RSI sat in the row's bucket and the ${c.ax.col} HARSI RSI in the column's bucket.`, read: "Click a cell for its dates and names. •• / • = false-discovery q < 0.05 / < 0.10. Cells under the min sample show just their count." }) },
  { key: "grid.weeklyAlone", header: (c) => `${cap(c.ax.row)} alone`,
    help: (c) => ({ does: `The row's ${c.ax.row} bucket on its own, ignoring the ${c.ax.col} RSI: the same statistic of the ${c.h} forward return over every day in that ${c.ax.row} bucket.` }) },
  { key: "grid.dailyAlone", header: (c) => `${cap(c.ax.col)} alone`,
    help: (c) => ({ does: `The column's ${c.ax.col} bucket on its own, ignoring the ${c.ax.row} RSI (${c.h} forward return).`, read: "The corner cell at the end of this row is the average over all days (the normal level)." }) },
  { key: "today.ticker", header: "Ticker", help: { does: "Each name in the run. Click a row to open its cell's drill-down." } },
  { key: "today.wRsi", header: (c) => `${cap(c.ax.row)} RSI`, help: (c) => ({ does: `Today's ${c.ax.row} HARSI RSI (${doneWord(c.ax.row)}${c.ax.row === "weekly" ? ", or the in-progress week in live mode" : ""}).` }) },
  { key: "today.dRsi", header: (c) => `${cap(c.ax.col)} RSI`, help: (c) => ({ does: `Today's ${c.ax.col} HARSI RSI${c.ax.col === "weekly" ? " (last completed week)" : ""}.` }) },
  { key: "today.w", header: (c) => `${cap(c.ax.row)} bucket`, help: (c) => ({ does: `The ${c.ax.row} bucket the name sits in today, under the decile meaning picked above the table (D1–D10, or the RSI band for fixed levels).`, read: `Filter on 1–10: e.g. 7-10 = a hot ${c.ax.row}. Click a row to open today's cell.` }) },
  { key: "today.d", header: (c) => `${cap(c.ax.col)} bucket`, help: (c) => ({ does: `The ${c.ax.col} bucket the name sits in today, under the same decile meaning.`, read: `Filter on 1–10: e.g. 1-4 = a cooled ${c.ax.col}.` }) },
  { key: "today.wCol", header: "W candle", help: { does: `Colour of the last completed week's HARSI candle — the Charts HARSI candles (Heikin-Ashi candles of the RSI line) at the Charts default RSI ${PULLBACK_RSI_LENGTH}, not this run's RSI ${HARSI_DECILE_DEFAULTS.rsiLength}.` } },
  { key: "today.dCol", header: "D candle", help: { does: `Colour of today's daily HARSI candle at the Charts default RSI ${PULLBACK_RSI_LENGTH}.` } },
  { key: "today.setup", header: "Pullback setup",
    help: { does: `A pullback setup that fired in the last ${PULLBACK_FRESH_BARS} bars, at RSI ${PULLBACK_RSI_LENGTH} on own-history deciles: "${PULLBACK_LABEL.wred}" or "${PULLBACK_LABEL.dflip}". Bars ago in brackets (0 = today).`,
      read: "From the 2026-11-19 HARSI study (docs/harsi-mtf-study-results.md §6, this app's timing): Weekly red flip beat other REITs by about +42 bp over the next month (+123 bp over 3 months, t 2.5) and held since 2021. Daily green flip is weaker: +34 bp (t 1.6), +11 since 2021. Relative to peers, not a market-timing call.",
      note: `Uses RSI ${PULLBACK_RSI_LENGTH} whatever this run's settings; the bucket columns stay at the run's RSI ${HARSI_DECILE_DEFAULTS.rsiLength}. Same rule as the Universal Screener's "HARSI pullback" RSI 14 presets.` } },
  { key: "today.n", header: "Cell sample",
    help: (c) => ({ ...GH.sampleSize(`past ${sampleWord(c)} in today's cell, across all names, in the date range the All / Train / Test switch picks`), note: "All = whole range; Train = before the test start; Test = from the test start." }) },
  { key: "today.avg", unit: "%", header: (c) => `Cell avg fwd ${c.h} %`,
    help: (c) => ({ does: `Average ${c.h} forward return over the past days in today's cell.`, read: "Blank when the cell has fewer past days than the min sample." }) },
  { key: "today.excess", unit: "pp", header: (c) => `${G.vsNormal(c.h)} (pp)`,
    help: (c) => ({ does: `Cell avg fwd ${c.h} minus the average ${c.h} forward return over all days in the same All / Train / Test range${c.entries ? " (all days, not just entries)" : ""}.`, read: "Positive = better than normal. The table is sorted on this, best first." }) },
  { key: "today.pctUp", unit: "%", header: (c) => G.pctUp(c.h),
    help: (c) => ({ does: `Share of the past days in today's cell followed by a positive ${c.h} return.` }) },
  { key: "tt.cell", header: "Train's best / worst cells", help: { does: "The 5 best (▲) and 5 worst (▼) cells by noise-adjusted vs-normal return in the TRAIN period." } },
  { key: "tt.train", unit: "pp", header: "vs normal (train)",
    help: (c) => ({ does: `Cell avg fwd ${c.h} minus the train period's all-days average (train period only).` }) },
  { key: "tt.test", unit: "pp", header: "vs normal (test)",
    help: (c) => ({ does: `The same cell's avg fwd ${c.h} minus the test period's all-days average, from the test start on.`, read: "Same sign as the train column = the cell held up out of sample." }) },
  { key: "tt.testN", header: "Test sample",
    help: (c) => ({ ...GH.sampleSize(`${sampleWord(c)} in this cell during the test period`) }) },
];
const HD_COL = catalogIndex(HD_DEFS);
function HdHead({ k, ctx, align = "right" }: { k: string; ctx: HdCtx; align?: "left" | "right" }) {
  return <ColHead label={headerOf(HD_COL[k], ctx)} col={k} hintId={`col-hd-${k}`} hint={helpOf(HD_COL[k], ctx)} align={align} />;
}

const decLabel = (mode: DecileMode, k: number) => (mode === "fixed" ? `${k * 10}–${k * 10 + 10}` : `D${k + 1}`);

// ── Today table rows: sortable + filterable (pullback screen) ──
type TodayRow = ReturnType<typeof todayCells>[number] & {
  w: number | null; d: number | null; setup: string | null;
  /** Cell avg fwd return and % up in DISPLAYED units (%), null under the min sample (cell shows —). */
  avg: number | null; up: number | null;
};
const SETUP_SHORT: Record<"dflip" | "wred", string> = { dflip: "Daily green flip", wred: "Weekly red flip" };
const colWord = (c: 0 | 1 | null | undefined) => (c === 1 ? "green" : c === 0 ? "red" : null);
const todayColumns = (ax: AxNames): FilterColumn<TodayRow>[] => [
  { key: "today.ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
  { key: "today.wRsi", type: "num", label: `${cap(ax.row)} RSI`, get: (r) => r.wRsi },
  { key: "today.dRsi", type: "num", label: `${cap(ax.col)} RSI`, get: (r) => r.dRsi },
  { key: "today.w", type: "num", label: `${cap(ax.row)} bucket`, get: (r) => r.w },
  { key: "today.d", type: "num", label: `${cap(ax.col)} bucket`, get: (r) => r.d },
  { key: "today.wCol", type: "cat", label: "W candle", get: (r) => colWord(r.wCol) },
  { key: "today.dCol", type: "cat", label: "D candle", get: (r) => colWord(r.dCol) },
  { key: "today.setup", type: "cat", label: "Pullback setup", get: (r) => r.setup },
  { key: "today.n", type: "num", label: "Cell sample", get: (r) => r.cell?.n ?? null },
  // Displayed in % → filter in % (column-filter rule: displayed units).
  { key: "today.avg", type: "num", label: "Cell avg", get: (r) => r.avg },
  { key: "today.excess", type: "num", label: "vs normal", get: (r) => (Number.isFinite(r.excess) ? r.excess * 100 : null) },
  { key: "today.pctUp", type: "num", label: "% up", get: (r) => r.up },
];
const TODAY_COLUMNS = todayColumns(AXES_NAMES.wd);
const TODAY_COLUMNS_BY_AXES: Record<DecileAxes, FilterColumn<TodayRow>[]> = { wd: TODAY_COLUMNS, md: todayColumns(AXES_NAMES.md), mw: todayColumns(AXES_NAMES.mw) };
const todaySortValue = (r: TodayRow, key: string): number | string | null => {
  if (key === "today.ticker") return r.ticker;
  if (key === "today.setup") return r.setup ? (r.pullback?.barsAgo != null ? 100 - r.pullback.barsAgo : 1) : null; // freshest first
  const c = TODAY_COLUMNS.find((x) => x.key === key);
  const v = c?.get(r);
  if (key === "today.wCol" || key === "today.dCol") return v === "green" ? 1 : v === "red" ? 0 : null;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};
const pct = (v: number, d = 1) => (Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${(v * 100).toFixed(d)}%` : "—");

function cellColor(v: number, scale: number): string {
  if (!Number.isFinite(v)) return "transparent";
  const a = Math.min(1, Math.abs(v) / scale);
  return v >= 0 ? `rgba(16,185,129,${0.12 + a * 0.6})` : `rgba(244,63,94,${0.12 + a * 0.6})`;
}

interface Inputs { inputs: DecileTickerInput[]; names: Map<string, string> }

/** The page's date range may hold Date objects or ISO strings → "YYYY-MM-DD" ("" = open). */
const toIso = (v: unknown): string => {
  if (!v) return "";
  if (v instanceof Date) return isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  const s = String(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : "";
};

export default function HarsiDecilesView({ tickers, allTickers, dateRange, cfg: cfgIn, onCfg }: {
  /** The app universe (scope "universe"). */
  tickers: { ticker: string; name?: string }[];
  /** Every workbook name (the group picker's pool). */
  allTickers: any[];
  dateRange: { start: unknown; end: unknown };
  /** Settings held by the page (persisted, in workspaces and presets). */
  cfg: DecilesCfg;
  onCfg: (next: DecilesCfg) => void;
}) {
  const cfg = normalizeDecilesCfg(cfgIn);
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  const patch = (p: Partial<DecilesCfg>) => onCfg({ ...cfgRef.current, ...p });
  const startIso = toIso(dateRange.start);
  const endIso = toIso(dateRange.end);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DecileResult | null>(null);
  const dataRef = useRef<Inputs | null>(null);
  // Signal metric (docs/metric-expansion-partial-plan.md P6): the HARSI RSIs run on the metric,
  // forward returns on price. undefined = price.
  const signalMetric = cfg.signalMetric;
  /** The metric the shown result was computed on ("" = price) — the caption follows the RESULT. */
  const [resultMetric, setResultMetric] = useState<string>("");
  /** Names a metric run left out (no metric / too sparse for a daily grid). */
  const [skipNote, setSkipNote] = useState<string | null>(null);
  // Runs tag themselves; a metric switch bumps the token so a run in flight can't land under it.
  const runTokenRef = useRef(0);
  const setSignalMetric = (m: string) => {
    const next = !m || m === "close" ? undefined : m;
    if ((next ?? "") === (signalMetric ?? "")) return;
    runTokenRef.current++;
    setResult(null); setSel(null); setSkipNote(null); setError(null);
    setRunning(false); setProgress(null);
    patch({ signalMetric: next });
  };
  const horizon = cfg.horizon;
  const setHorizon = (v: string) => patch({ horizon: v });
  const metric = cfg.metric as Metric;
  const setMetric = (v: Metric) => patch({ metric: v });
  const minN = cfg.minN;
  const setMinN = (v: number) => patch({ minN: v });
  const [sel, setSel] = useState<{ mode: DecileMode; w: number; d: number } | null>(null);
  const todayMode = cfg.todayMode as DecileMode;
  const setTodayMode = (v: DecileMode) => patch({ todayMode: v });
  const split = cfg.split as DecileSplit;
  const setSplit = (v: DecileSplit) => patch({ split: v });
  const testStartIn = cfg.testStart;
  const setTestStartIn = (v: string) => patch({ testStart: v });
  const sigOnly = cfg.sigOnly;
  const setSigOnly = (v: boolean) => patch({ sigOnly: v });
  const events = cfg.events;
  /** The grids the view reads: every day, or only cell-entry days. */
  const gridsOf = (r: DecileResult) => (events === "entries" ? r.entryGrids : r.grids);
  /** The axes the shown grids were run on (the control's pick until a run lands). */
  const axes: DecileAxes = result?.axes ?? cfg.axes;
  const ax = AXES_NAMES[axes];
  const hdCtx: HdCtx = { h: horizon, entries: events === "entries", ax };
  const toggleMode = (m: DecileMode) => {
    const has = cfg.modes.includes(m);
    const next = has ? cfg.modes.filter((x) => x !== m) : [...cfg.modes, m];
    if (next.length) patch({ modes: (["own", "fixed", "xs"] as DecileMode[]).filter((x) => next.includes(x)) });
  };

  // ── Scope: app universe, a classification group (any FactSet/BICS group,
  //    workbook or Global, plus typed names), or a saved basket ──
  const { baskets } = useBaskets();
  const basketList = useMemo(() => listedBaskets(baskets as any[]), [baskets]);
  const group = useGroupScope(allTickers as ScopeRow[], "hd-group");
  const { hydrate: hydrateGroup, serialize: serializeGroup } = group;
  useEffect(() => {
    // The group always starts from blank, then the saved rule (once on mount).
    const g = cfgRef.current.group;
    hydrateGroup(g ? { ...g, nations: g.nations ?? [], exchanges: g.exchanges ?? [], limit: g.limit ?? null, manual: g.manual ?? [], start: "blank" } : { start: "blank" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const groupPasses = useRef(0);
  useEffect(() => {
    if (groupPasses.current++ === 0) return; // mount pass: state still empty
    const sz = serializeGroup();
    const next: SavedScope = { source: sz.source, filters: sz.filters as Record<string, string[]>, nations: sz.nations, exchanges: sz.exchanges, limit: sz.limit, ...(sz.manual.length ? { manual: sz.manual } : {}) };
    if (JSON.stringify(next) !== JSON.stringify(cfgRef.current.group ?? null)) patch({ group: next });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serializeGroup]);
  const { start: groupStart, setStart: setGroupStart } = group;
  useEffect(() => { if (groupStart !== "blank") setGroupStart("blank"); }, [groupStart, setGroupStart]);

  const runList = useMemo((): { ticker: string; name?: string }[] => {
    if (cfg.scope === "group") {
      const seen = new Set<string>();
      return group.members
        .map((r: any) => ({ ticker: (scopeSymbolOf(r) ?? "").toUpperCase(), name: r.name }))
        .filter((t) => t.ticker && !seen.has(t.ticker) && (seen.add(t.ticker), true));
    }
    if (cfg.scope === "basket") {
      const b = basketList.find((x: any) => x.id === cfg.basketId);
      return b ? (b.tickers as string[]).map((t) => ({ ticker: t, name: t })) : [];
    }
    return tickers;
  }, [cfg.scope, cfg.basketId, group.members, basketList, tickers]);
  const scopeLabel = cfg.scope === "group" ? "group" : cfg.scope === "basket" ? (basketList.find((x: any) => x.id === cfg.basketId)?.name ?? "basket") : "app universe";
  const hi = DECILE_HORIZONS.findIndex((h) => h.label === horizon);

  const lastScopeRef = useRef("app universe");
  const run = async () => {
    lastScopeRef.current = scopeLabel;
    const token = ++runTokenRef.current;
    const live = () => token === runTokenRef.current;
    const metric = signalMetric ?? null;
    setRunning(true); setError(null); setResult(null); setSel(null); setSkipNote(null);
    try {
      const list = runList.slice();
      setProgress({ done: 0, total: list.length });
      const inputs: DecileTickerInput[] = [];
      const names = new Map<string, string>();
      // Metric runs: the metric for every name in ONE batch request; names whose metric is
      // monthly / quarterly are refused (the daily grid needs a daily-changing series).
      const metricAll = metric ? await getMetricSeriesForTickers(list.map((t) => t.ticker), [metric]).catch(() => ({} as Record<string, Record<string, { time: string; value: number }[]>>)) : null;
      if (!live()) return;
      let noMetric = 0;
      const blocked: string[] = [];
      let blockReason = "";
      let done = 0, next = 0;
      const lane = async () => {
        while (next < list.length && live()) {
          const t = list[next++];
          try {
            const raw = await fetchTickerOHLCV(t.ticker);
            const n = raw.adjCloses.length;
            if (metric && n >= 300) {
              // HARSI on the metric (carried onto price dates, no lookahead; H = L = C), returns on price.
              const pts = metricPointsUpTo(Object.values(metricAll?.[t.ticker] ?? {})[0] ?? [], raw.dates[n - 1]);
              const ss = pts.length ? splitOntoPrice(pts, raw.dates, raw.adjCloses, { metric }) : null;
              if (!ss || ss.dates.length < 300 || ss.stopped) { noMetric++; } // none, too short, or stopped
              else {
                const gate = densityGate("seasonal", pts.filter((p) => p.time >= ss.dates[0]));
                if (gate.verdict === "block") { blocked.push(t.ticker); blockReason = gate.reason; }
                else {
                  inputs.push({ ticker: t.ticker, dates: ss.dates, closes: ss.signal, highs: ss.signal, lows: ss.signal, priceCloses: ss.price });
                  names.set(t.ticker, t.name ?? t.ticker);
                }
              }
            } else if (n >= 300) {
              const highs = new Array(n), lows = new Array(n);
              for (let i = 0; i < n; i++) {
                const c = raw.closes[i], ac = raw.adjCloses[i];
                const ratio = Number.isFinite(c) && c > 0 && Number.isFinite(ac) ? ac / c : 1;
                highs[i] = raw.highs[i] * ratio; lows[i] = raw.lows[i] * ratio;
              }
              inputs.push({ ticker: t.ticker, dates: raw.dates, closes: raw.adjCloses, highs, lows });
              names.set(t.ticker, t.name ?? t.ticker);
            }
          } catch { /* skip name */ }
          done++;
          if (live()) setProgress({ done, total: list.length });
        }
      };
      await Promise.all(Array.from({ length: Math.min(6, list.length) }, lane));
      if (!live()) return;
      if (metric) {
        const parts: string[] = [];
        if (blocked.length) parts.push(`${blocked.length} name${blocked.length === 1 ? "" : "s"} blocked: ${blockReason}`);
        if (noMetric) parts.push(`${noMetric} name${noMetric === 1 ? "" : "s"} without enough ${metric} history`);
        setSkipNote(parts.length ? parts.join(" · ") : null);
        if (!inputs.length) {
          setError(blocked.length ? `${metric} can't drive the daily grid: ${blockReason}` : `No name has enough ${metric} history (300 days where both the metric and the price exist).`);
          return;
        }
      }
      inputs.sort((a, b) => a.ticker.localeCompare(b.ticker));
      dataRef.current = { inputs, names };
      const worker = new Worker(new URL("../../workers/harsiDeciles.worker.ts", import.meta.url), { type: "module" });
      const res = await new Promise<DecileResult>((resolve, reject) => {
        worker.onmessage = (e) => (e.data?.type === "result" ? resolve(e.data.result) : reject(new Error(e.data?.error ?? "worker failed")));
        worker.onerror = (e) => reject(new Error(e.message));
        worker.postMessage({ type: "run", inputs, params: { startDate: startIso || undefined, endDate: endIso || undefined, testStart: testStartIn || undefined, weeklyMode: cfg.weeklyMode, axes: cfg.axes } });
      }).finally(() => worker.terminate());
      if (!live()) return; // signal metric switched mid-run: drop the stale result
      setResult(res);
      setResultMetric(metric ?? "");
    } catch (e: any) {
      if (live()) setError(String(e?.message ?? e));
    } finally {
      if (live()) { setRunning(false); setProgress(null); }
    }
  };

  const valueOf = (c: CellStat, base: CellStat): number =>
    metric === "excess" ? c.mean - base.mean : metric === "shrunk" ? c.shrunk : metric === "mean" ? c.mean : metric === "median" ? c.median : metric === "hit" ? c.hit - base.hit : c.n;
  const tip = (c: CellStat, base: CellStat) =>
    `n ${c.n.toLocaleString()} · ${c.blocks} blocks (effective sample) · avg ${pct(c.mean)} (normal ${pct(base.mean)}) · median ${pct(c.median)} · % up ${(c.hit * 100).toFixed(0)}%\n` +
    (Number.isFinite(c.tc)
      ? `clustered t ${c.tc.toFixed(2)} · q ${Number.isFinite(c.q) ? c.q.toFixed(3) : "—"} · shrunk excess ${pct(c.shrunk, 2)}`
      : `too few blocks (< ${MIN_BLOCKS}) for a clustered t`) +
    ` · naive t ${Number.isFinite(c.t) ? c.t.toFixed(1) : "—"}`;

  const Heatmap = ({ mode }: { mode: DecileMode }) => {
    if (!result || hi < 0) return null;
    const g = gridsOf(result)[mode][split];
    const base = g.baseline[hi];
    const cells = g.cells[hi];
    const vals = cells.flat().filter((c) => c.n >= minN).map((c) => Math.abs(valueOf(c, base))).filter(Number.isFinite).sort((a, b) => a - b);
    const scale = metric === "n" ? 1 : Math.max(1e-6, vals[Math.floor(vals.length * 0.9)] ?? 0.01);
    const show = (c: CellStat) => (metric === "n" ? String(c.n) : metric === "hit" ? `${(c.hit * 100).toFixed(0)}%` : pct(metric === "excess" ? c.mean - base.mean : metric === "shrunk" ? c.shrunk : metric === "median" ? c.median : c.mean));
    const marg = (c: CellStat, key: string) => (
      <td key={key} className="px-1 py-0.5 text-center text-[9px] font-mono text-muted-foreground border border-border/30" style={{ background: c.n >= minN && metric !== "n" && metric !== "shrunk" ? cellColor(valueOf(c, base), scale) : undefined }} title={tip(c, base)}>
        {c.n >= minN ? (metric === "shrunk" ? pct(c.mean - base.mean) : show(c)) : "·"}
      </td>
    );
    return (
      <div className="min-w-0" data-testid={`hd-heatmap-${mode}`}>
        <div className="flex items-baseline gap-2 mb-1">
          <span className="text-[11px] font-mono font-bold">{MODE_LABEL[mode]}</span>
          <span className="text-[9px] text-muted-foreground truncate" title={MODE_HINT[mode]}>{MODE_HINT[mode]}</span>
        </div>
        <table className="border-collapse text-[10px] font-mono">
          <thead>
            <tr>
              <th className="px-1 text-[9px] text-muted-foreground text-left align-bottom font-normal max-w-[7rem]"><HdHead k="grid.corner" ctx={hdCtx} align="left" /></th>
              {Array.from({ length: 10 }, (_, d) => <th key={d} className="px-1 text-[9px] text-muted-foreground font-normal">{decLabel(mode, d)}</th>)}
              <th className="px-1 text-[9px] text-muted-foreground font-normal align-bottom"><HdHead k="grid.weeklyAlone" ctx={hdCtx} align="left" /></th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: 10 }, (_, w) => 9 - w).map((w) => (
              <tr key={w}>
                <th className="px-1 text-[9px] text-muted-foreground font-normal text-right whitespace-nowrap">{decLabel(mode, w)}</th>
                {cells[w].map((c, d) => {
                  const ok = c.n >= minN && (!sigOnly || c.q < 0.1);
                  const isSel = sel && sel.mode === mode && sel.w === w && sel.d === d;
                  return (
                    <td
                      key={d}
                      onClick={() => c.n > 0 && setSel({ mode, w, d })}
                      className={`w-12 h-7 text-center border border-border/30 ${c.n > 0 ? "cursor-pointer" : ""} ${isSel ? "outline outline-2 outline-primary" : ""}`}
                      style={{ background: ok && metric !== "n" ? cellColor(valueOf(c, base), scale) : undefined }}
                      title={`${cap(ax.row)} ${decLabel(mode, w)} × ${ax.col} ${decLabel(mode, d)} · ${horizon} · ${SPLIT_LABEL[split]}\n${tip(c, base)}`}
                      data-testid={`hd-cell-${mode}-${w}-${d}`}
                    >
                      {ok ? <>{show(c)}{sigMark(c) && <span className="text-[8px] align-super ml-px">{sigMark(c)}</span>}</> : c.n > 0 ? <span className="text-muted-foreground dark:text-muted-foreground/85">{c.n}</span> : ""}
                    </td>
                  );
                })}
                {marg(g.rows[hi][w], "rowm")}
              </tr>
            ))}
            <tr>
              <th className="px-1 text-[9px] text-muted-foreground font-normal text-right"><HdHead k="grid.dailyAlone" ctx={hdCtx} /></th>
              {g.cols[hi].map((c, d) => marg(c, `c${d}`))}
              <td className="px-1 text-center text-[9px] font-mono border border-border/30" title="Normal: the average over all days (unconditional baseline)">{pct(base.mean)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    );
  };

  const drill = useMemo(() => {
    if (!sel || !result || !dataRef.current) return null;
    const flat = result.obs[sel.mode][sel.w * 10 + sel.d] ?? [];
    const days = DECILE_HORIZONS[hi]?.days ?? 21;
    const rows: { ticker: string; date: string; ret: number | null; origin: number }[] = [];
    const perTicker = new Map<string, { n: number; sum: number }>();
    const perOrigin = new Map<number, { n: number; sum: number; hits: number }>();
    for (let k = 0; k < flat.length; k += 3) {
      const inp = dataRef.current.inputs[flat[k]];
      const i = flat[k + 1];
      const origin = flat[k + 2];
      if (!inp) continue;
      if (events === "entries" && origin < 0) continue;
      const j = i + days;
      const px = inp.priceCloses ?? inp.closes; // forward returns on price (metric runs)
      const ret = j < px.length ? px[j] / px[i] - 1 : null;
      rows.push({ ticker: inp.ticker, date: inp.dates[i], ret, origin });
      if (ret != null) {
        const p = perTicker.get(inp.ticker) ?? { n: 0, sum: 0 }; p.n++; p.sum += ret; perTicker.set(inp.ticker, p);
        if (origin >= 0) { const o = perOrigin.get(origin) ?? { n: 0, sum: 0, hits: 0 }; o.n++; o.sum += ret; if (ret > 0) o.hits++; perOrigin.set(origin, o); }
      }
    }
    rows.sort((a, b) => (a.date < b.date ? 1 : -1));
    const tickers = [...perTicker.entries()].map(([t, p]) => ({ t, n: p.n, avg: p.sum / p.n })).sort((a, b) => b.n - a.n);
    const origins = [...perOrigin.entries()].map(([c, o]) => ({ w: Math.floor(c / 10), d: c % 10, n: o.n, avg: o.sum / o.n, hit: o.hits / o.n })).sort((a, b) => b.n - a.n);
    return { rows, tickers, origins, total: rows.length };
  }, [sel, result, hi, events]);

  // Follows the All / Train / Test switch (cell history and baseline from the same split).
  const today = useMemo(() => (!result || hi < 0 ? [] : todayCells(result, todayMode, split, hi, minN, events)), [result, todayMode, split, hi, minN, events]);
  // Today as a screen: bucket numbers 1–10, candle colours, the pullback setup; sortable + filterable.
  const todayRows = useMemo<TodayRow[]>(() => today.map((r) => ({
    ...r,
    w: r.pos ? r.pos.w + 1 : null,
    d: r.pos ? r.pos.d + 1 : null,
    setup: r.pullback ? SETUP_SHORT[r.pullback.variant] : null,
    avg: r.cell && r.cell.n >= minN ? r.cell.mean * 100 : null,
    up: r.cell && r.cell.n >= minN ? r.cell.hit * 100 : null,
  })), [today, minN]);
  const todayCf = useColumnFilters(TODAY_COLUMNS_BY_AXES[axes], { persistKey: "harsi-deciles-today" });
  const todaySort = useTableSort<TodayRow>("", "desc", "desc", "harsi-deciles-today");
  const todayShown = useMemo(() => todaySort.apply(todayCf.apply(todayRows), todaySortValue), [todayRows, todayCf.apply, todaySort.apply]);
  /** One click: the pullback zone (hot rows D7–D10 × cooled columns D1–D4) on own-history deciles. */
  const showPullbackZone = () => {
    if (todayMode !== "own") setTodayMode("own");
    todayCf.setFilter("today.w", "7-10");
    todayCf.setFilter("today.d", "1-4");
  };
  const showPullbackSetups = () => todayCf.setFilter("today.setup", [SETUP_SHORT.dflip, SETUP_SHORT.wred]);
  const todayHead = (k: string, align: "left" | "right" = "right") => (
    <ColHead label={headerOf(HD_COL[k], hdCtx)} col={k} hintId={`col-hd-${k}`} hint={helpOf(HD_COL[k], hdCtx)} align={align}
      sort={todaySort} filter={<ColumnFilterButton cf={todayCf} columnKey={k} rows={todayRows} />} />
  );

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3" data-testid="hd-root">
      <div className="flex items-center gap-3 flex-wrap text-[11px] font-mono">
        <span className="text-muted-foreground">scope</span>
        <span className="inline-flex rounded border border-border overflow-hidden">
          {(["universe", "group", "basket"] as const).map((k) => (
            <button key={k} type="button" onClick={() => patch({ scope: k })} data-testid={`hd-scope-${k}`}
              className={`px-1.5 py-0.5 ${cfg.scope === k ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}>
              {k === "universe" ? "App universe" : k === "group" ? "Group" : "Basket"}
            </button>
          ))}
        </span>
        {cfg.scope === "basket" && (
          <select value={cfg.basketId ?? ""} onChange={(e) => patch({ basketId: e.target.value || undefined })}
            className="bg-background border border-border rounded px-1 py-0.5" data-testid="hd-basket">
            <option value="">Pick a basket…</option>
            {basketList.map((b: any) => <option key={b.id} value={b.id}>{b.name} ({b.tickers.length})</option>)}
          </select>
        )}
        <span className="text-muted-foreground">signal on</span>
        <Hinted id="hd-signal-metric" hint={SIGNAL_METRIC_HINT}><span>
          <MetricPicker
            value={signalMetric ?? "close"}
            onChange={setSignalMetric}
            includePrice
            dense
            testId="hd-signal-metric"
            disabled={running}
            triggerClassName="text-[11px] font-mono h-[22px] max-w-[200px]"
          />
        </span></Hinted>
        <ValuationAsOfChip metrics={[signalMetric]} tickers={runList.map((r) => r.ticker)} compact testId="hd-asof-chip" />
        <button type="button" onClick={run} disabled={running || runList.length === 0}
          className="inline-flex items-center gap-1 px-3 py-1 rounded bg-primary text-primary-foreground font-bold disabled:opacity-50" data-testid="hd-run">
          {running ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />} Run on {runList.length} names
        </button>
        {progress && <span className="text-muted-foreground" data-testid="hd-progress">loading {progress.done}/{progress.total}…</span>}
        <span className="text-muted-foreground">horizon</span>
        <span className="inline-flex rounded border border-border overflow-hidden">
          {DECILE_HORIZONS.map((h) => (
            <button key={h.label} type="button" onClick={() => setHorizon(h.label)} data-testid={`hd-h-${h.label}`}
              className={`px-1.5 py-0.5 ${horizon === h.label ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}>{h.label}</button>
          ))}
        </span>
        <span className="text-muted-foreground">show</span>
        <select value={metric} onChange={(e) => setMetric(e.target.value as Metric)} className="bg-background border border-border rounded px-1 py-0.5" data-testid="hd-metric">
          <option value="excess">Avg return − normal (pp)</option>
          <option value="shrunk">vs normal, noise-adjusted (pp)</option>
          <option value="mean">Avg return</option>
          <option value="median">Median return</option>
          <option value="hit">% up (shaded vs normal)</option>
          <option value="n">Observations</option>
        </select>
        <label className="flex items-center gap-1 text-muted-foreground" title="Cells with fewer observations are greyed (just the count is shown)">
          min n <input type="number" min={1} value={minN} onChange={(e) => setMinN(Math.max(1, Number(e.target.value) || 1))} className="w-14 bg-background border border-border rounded px-1 py-0.5" data-testid="hd-min-n" />
        </label>
        <span className="text-muted-foreground">deciles</span>
        <span className="inline-flex rounded border border-border overflow-hidden">
          {(["own", "fixed", "xs"] as DecileMode[]).map((m) => (
            <button key={m} type="button" onClick={() => toggleMode(m)} data-testid={`hd-mode-${m}`} title={MODE_HINT[m]}
              className={`px-1.5 py-0.5 ${cfg.modes.includes(m) ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}>
              {m === "own" ? "Own history" : m === "fixed" ? "Fixed levels" : "Vs peers"}
            </button>
          ))}
        </span>
        <span className="text-muted-foreground" title="Rows × columns timeframes: weekly × daily (the original study), monthly × daily or monthly × weekly. Monthly and weekly-as-columns use the last COMPLETED month / week on each day (no lookahead); the 2026-11-19 study found monthly-percentile combos significant. Re-run to apply.">axes</span>
        <span className="inline-flex rounded border border-border overflow-hidden">
          {DECILE_AXES.map((a) => (
            <button key={a} type="button" onClick={() => patch({ axes: a })} data-testid={`hd-axes-${a}`}
              className={`px-1.5 py-0.5 ${cfg.axes === a ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}>
              {AXES_NAMES[a].label}
            </button>
          ))}
        </span>
        <span className="text-muted-foreground" title="Weekly value on each day: the last completed week (no lookahead) or the in-progress week so far (what a weekly chart shows mid-week). Weekly × daily only. Re-run to apply.">weekly</span>
        <span className={`inline-flex rounded border border-border overflow-hidden ${cfg.axes !== "wd" ? "opacity-40 pointer-events-none" : ""}`}>
          {(["completed", "live"] as const).map((m) => (
            <button key={m} type="button" onClick={() => patch({ weeklyMode: m })} data-testid={`hd-weekly-${m}`}
              className={`px-1.5 py-0.5 ${cfg.weeklyMode === m ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}>
              {m === "completed" ? "Completed" : "Live"}
            </button>
          ))}
        </span>
        <span className="text-muted-foreground" title="Every day a name sits in a cell, or only the day it ENTERS the cell (from a different cell) — entries are closer to a tradable signal">events</span>
        <span className="inline-flex rounded border border-border overflow-hidden">
          {(["all", "entries"] as const).map((m) => (
            <button key={m} type="button" onClick={() => patch({ events: m })} data-testid={`hd-events-${m}`}
              className={`px-1.5 py-0.5 ${events === m ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}>
              {m === "all" ? "All days" : "Entries only"}
            </button>
          ))}
        </span>
        <span className="text-muted-foreground">sample</span>
        <span className="inline-flex rounded border border-border overflow-hidden">
          {(["all", "train", "test"] as DecileSplit[]).map((sp) => (
            <button key={sp} type="button" onClick={() => setSplit(sp)} data-testid={`hd-split-${sp}`}
              className={`px-1.5 py-0.5 ${split === sp ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}>{SPLIT_LABEL[sp]}</button>
          ))}
        </span>
        <label className="flex items-center gap-1 text-muted-foreground" title="First day of the TEST period (re-run to apply). Blank = 60% of the date span.">
          test from <input type="date" value={testStartIn} onChange={(e) => setTestStartIn(e.target.value)} className="bg-background border border-border rounded px-1 py-0.5" data-testid="hd-test-start" />
        </label>
        <label className="flex items-center gap-1 text-muted-foreground" title="Grey out cells whose false-discovery q ≥ 0.10">
          <input type="checkbox" checked={sigOnly} onChange={(e) => setSigOnly(e.target.checked)} data-testid="hd-sig-only" /> significant only
        </label>
        <span className="text-[10px] text-muted-foreground">
          HARSI RSI {HARSI_DECILE_DEFAULTS.rsiLength} · candle {HARSI_DECILE_DEFAULTS.candleLength} · {cfg.axes === "wd" ? "weekly = last completed week" : cfg.axes === "md" ? "monthly = last completed month" : "monthly / weekly = last completed month / week"} · {startIso || "start"} → {endIso || "today"}
        </span>
      </div>
      {cfg.scope === "group" && (
        <div data-testid="hd-group">
          <GroupScopeControl scope={group} dailySessions={false} showStart={false} />
          {runList.length === 0 && <div className="text-[10px] text-muted-foreground mt-1">Pick a group (any classification level, workbook or Global) or add names.</div>}
        </div>
      )}
      {error && <div className="text-rose-400 text-xs" data-testid="hd-error">{error}</div>}
      {skipNote && !error && <div className="text-amber-400 text-[10px] font-mono" data-testid="hd-density-note">{skipNote}</div>}
      {result && resultMetric && (
        <div className="text-[10px] font-mono text-amber-300" data-testid="hd-signal-note">
          Signal on {resultMetric} · returns on price — the {ax.row} × {ax.col} HARSI RSIs are computed on {resultMetric} (carried onto trading days, no lookahead); every forward return is the stock's price move.
        </div>
      )}
      {!result && !running && (
        <div className="text-xs text-muted-foreground max-w-3xl">
          For every name and day: the {ax.row} HARSI RSI ({doneWord(ax.row)}, so no lookahead) and the {ax.col} HARSI RSI{ax.col === "weekly" ? " (last completed week)" : ""}, each bucketed into deciles,
          then what the stock did over the next 1W–6M. Two grids side by side: deciles of each stock's own history, and fixed RSI levels.
          Uses the universe selected at the top of the app. Observation counts include overlapping days (adjusted statistics come in a later phase).
        </div>
      )}
      {result && (
        <>
          <div className="text-[10px] font-mono text-muted-foreground" data-testid="hd-summary">
            {result.nTickers} names ({lastScopeRef.current}) · {result.nObs.toLocaleString()} name-days · {SPLIT_LABEL[split]}
            {split !== "all" ? ` (${split === "train" ? "before" : "from"} ${result.testStart})` : ` · test from ${result.testStart}`} · baseline {horizon}:{" "}
            {pct(result.grids.own[split].baseline[hi]?.mean ?? NaN)} avg, {((result.grids.own[split].baseline[hi]?.hit ?? NaN) * 100).toFixed(0)}% hit ·
            {" "}{ax.label} · {result.axes === "wd"
              ? <>weekly = {result.weeklyMode === "live" ? "LIVE in-progress week" : "last completed week"}{cfg.weeklyMode === "live" && result.weeklyMode !== "live" ? " (live needs default HARSI settings)" : ""}</>
              : <>{ax.row} = {doneWord(ax.row)}{ax.col === "weekly" ? `, ${ax.col} = ${doneWord(ax.col)}` : ""}</>} ·
            {" "}{events === "entries" ? "cells show ENTRY days only (vs the all-days baseline)" : "cells show every day in the cell"} ·
            {" "}• q &lt; 0.10, •• q &lt; 0.05 (false-discovery adjusted, clustered in calendar blocks of 2 × {horizon}) · click a cell for its dates and names
          </div>
          <div className="flex items-center gap-2 text-[10px] font-mono">
            <button type="button" onClick={() => downloadGridCsv(result, ax)} data-testid="hd-csv-grid"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground"
              title="Every cell, marginal and baseline for both decile meanings × all / train / test × every horizon (long format)">
              <Download className="w-3 h-3" /> Grid CSV
            </button>
            <button type="button" onClick={() => downloadTodayCsv(result, hi, horizon, minN, ax)} data-testid="hd-csv-today"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground"
              title="Every name's current RSIs and cells, with both cells' history at this horizon">
              <Download className="w-3 h-3" /> Today CSV
            </button>
          </div>
          <div className="flex gap-6 flex-wrap">
            {cfg.modes.map((m) => <Heatmap key={m} mode={m} />)}
          </div>

          <TrainTest result={result} hi={hi} minN={minN} horizon={horizon} events={events} modes={cfg.modes} ax={ax} />

          {sel && drill && (
            <div className="border border-border rounded p-2" data-testid="hd-drill">
              <div className="flex items-center gap-2 text-[11px] font-mono mb-1">
                <span className="font-bold">{MODE_LABEL[sel.mode]} · {ax.row} {decLabel(sel.mode, sel.w)} × {ax.col} {decLabel(sel.mode, sel.d)} · {horizon}</span>
                <span className="text-muted-foreground">{drill.total.toLocaleString()} {events === "entries" ? "entries" : "name-days"}</span>
                {sel.mode !== "xs" ? (() => {
                  // Nightly alert: a name of this run ENTERS this cell (own-history / fixed only —
                  // vs-peers deciles depend on the whole group, so they can't be checked per name).
                  const alertCfg = {
                    tickers: dataRef.current?.inputs.map((i) => i.ticker) ?? runList.map((t) => t.ticker),
                    mode: sel.mode as "own" | "fixed", cells: [{ w: sel.w, d: sel.d }], fireOn: "entered" as const, weeklyMode: result.weeklyMode,
                    ...(result.axes !== "wd" ? { axes: result.axes } : {}), // the cells were found on these axes
                    ...(resultMetric ? { metric: resultMetric } : {}), // the cells were found on this metric
                  };
                  const n = normalizeHarsiDecilesAlert(alertCfg);
                  return (
                    <span className="ml-auto" title="Nightly alert when any name of this run enters this cell">
                      <AlertMeButton
                        screenId={HARSI_DECILES_ALERT_KIND}
                        route={HARSI_DECILES_ALERT_ROUTE}
                        defaultName={"error" in n ? "HARSI deciles alert" : harsiDecilesAlertLabel(n)}
                        getSpec={() => buildHarsiDecilesAlertSpec(alertCfg)}
                        getConfig={() => cfg}
                        testIdPrefix="hd-alert"
                      />
                    </span>
                  );
                })() : <span className="ml-auto text-[10px] text-muted-foreground">alerts need own-history or fixed cells</span>}
                <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => setSel(null)} data-testid="hd-drill-close"><X className="w-3 h-3" /></button>
              </div>
              {drill.origins.length > 0 && (
                <div className="mb-2" data-testid="hd-drill-origins">
                  <div className="text-[10px] font-mono text-muted-foreground mb-0.5">
                    Came from (cell the bar before an entry) · {drill.origins.reduce((a, o) => a + o.n, 0).toLocaleString()} entries
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {drill.origins.slice(0, 12).map((o) => (
                      <span key={`${o.w}-${o.d}`} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-border text-[10px] font-mono"
                        title={`${o.n} entries from ${ax.row} ${decLabel(sel.mode, o.w)} × ${ax.col} ${decLabel(sel.mode, o.d)} · avg ${horizon} ${pct(o.avg)} · % up ${(o.hit * 100).toFixed(0)}%`}>
                        <span className="text-muted-foreground">from</span> {ax.r} {decLabel(sel.mode, o.w)} × {ax.c} {decLabel(sel.mode, o.d)}
                        <span className="text-muted-foreground">{o.n}</span>
                        <span className={o.avg >= 0 ? "text-emerald-400" : "text-rose-400"}>{pct(o.avg)}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4">
                <div className="max-h-64 overflow-y-auto">
                  <table className="w-full text-[10px] font-mono">
                    <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-muted-foreground"><tr><th className="text-left">Name</th><th className="text-right">Days</th><th className="text-right">Avg {horizon}</th></tr></thead>
                    <tbody>
                      {drill.tickers.map((t) => (
                        <tr key={t.t} className="border-t border-border/20">
                          <td className="whitespace-nowrap">{t.t}<OpenInChartsButton ticker={t.t} source="HARSI MTF Deciles" className="ml-1" testId={`hd-drill-open-charts-${t.t}`} /></td>
                          <td className="text-right">{t.n}</td>
                          <td className={`text-right ${t.avg >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{pct(t.avg)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="max-h-64 overflow-y-auto">
                  <table className="w-full text-[10px] font-mono">
                    <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-muted-foreground"><tr><th className="text-left">Date</th><th className="text-left">Name</th><th className="text-right">Fwd {horizon}</th></tr></thead>
                    <tbody>
                      {drill.rows.slice(0, 300).map((r, i) => (
                        <tr key={i} className="border-t border-border/20">
                          <td>{r.date}</td><td>{r.ticker}</td>
                          <td className={`text-right ${r.ret == null ? "text-muted-foreground" : r.ret >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{r.ret == null ? "open" : pct(r.ret)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {drill.rows.length > 300 && <div className="text-[9px] text-muted-foreground">latest 300 of {drill.rows.length}</div>}
                </div>
              </div>
            </div>
          )}

          <div className="border border-border rounded p-2" data-testid="hd-today">
            <div className="flex items-center gap-2 text-[11px] font-mono mb-1">
              <span className="font-bold">Today</span>
              <span className="text-muted-foreground">every name's current cell ({horizon} history of that cell{events === "entries" ? " — entry days only" : ""} · {SPLIT_LABEL[split]}{split !== "all" ? ` ${split === "train" ? "before" : "from"} ${result.testStart}` : ""}), best first · click a header to sort</span>
              <Hinted id="hd-today-pullback-zone" hint={{
                does: `Filter Today to the pullback zone: ${ax.row} bucket D7–D10 (hot) and ${ax.col} bucket D1–D4 (cooled), on own-history deciles (switches the table to them).`,
                read: axes === "wd" ? "Names sitting in a dip inside a strong weekly. The study's trigger is the daily HARSI candle turning green from here — see Pullback setup." : `Names sitting in a ${ax.col} dip inside a strong ${ax.row}.`,
              }}>
                <button type="button" onClick={showPullbackZone} data-testid="hd-today-pullback-zone"
                  className="ml-auto px-1.5 py-0.5 rounded border border-border text-[10px] text-muted-foreground hover:text-foreground">Pullback zone</button>
              </Hinted>
              {axes === "wd" && <Hinted id="hd-today-pullback-setups" hint={{
                does: `Filter Today to names where a pullback setup fired in the last ${PULLBACK_FRESH_BARS} bars (RSI ${PULLBACK_RSI_LENGTH}, the Charts candles): ${PULLBACK_LABEL.wred}, or ${PULLBACK_LABEL.dflip}.`,
                read: "The weekly red flip is the one with solid support; the daily green flip is weaker. Clear the filter from the chip bar above the table.",
              }}>
                <button type="button" onClick={showPullbackSetups} data-testid="hd-today-pullback-setups"
                  className="px-1.5 py-0.5 rounded border border-border text-[10px] text-muted-foreground hover:text-foreground">Setups firing</button>
              </Hinted>}
              <span className="inline-flex rounded border border-border overflow-hidden text-[10px]">
                {(["own", "fixed", "xs"] as DecileMode[]).map((m) => (
                  <button key={m} type="button" onClick={() => setTodayMode(m)} data-testid={`hd-today-mode-${m}`}
                    className={`px-1.5 py-0.5 ${todayMode === m ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}>{MODE_LABEL[m]}</button>
                ))}
              </span>
            </div>
            <ColumnFilterBar cf={todayCf} shown={todayShown.length} total={todayRows.length} className="mb-1" />
            <div className="max-h-80 overflow-y-auto">
              <table className="w-full text-[10px] font-mono" data-testid="hd-today-table">
                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-muted-foreground"><tr>
                  <th className="text-left align-bottom font-normal">{todayHead("today.ticker", "left")}</th>
                  {(axes === "wd" ? (["today.wRsi", "today.dRsi", "today.w", "today.d", "today.wCol", "today.dCol"] as const) : (["today.wRsi", "today.dRsi", "today.w", "today.d"] as const)).map((k) => (
                    <th key={k} className="text-right align-bottom font-normal">{todayHead(k)}</th>
                  ))}
                  {axes === "wd" && <th className="text-left align-bottom font-normal pl-2">{todayHead("today.setup", "left")}</th>}
                  {(["today.n", "today.avg", "today.excess", "today.pctUp"] as const).map((k) => (
                    <th key={k} className="text-right align-bottom font-normal">{todayHead(k)}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {todayShown.map((r) => (
                    <tr key={r.ticker} className={`border-t border-border/20 ${r.pos ? "cursor-pointer hover:bg-accent/20" : ""}`}
                      onClick={() => r.pos && setSel({ mode: todayMode, w: r.pos.w, d: r.pos.d })} data-testid={`hd-today-row-${r.ticker}`}>
                      <td className="whitespace-nowrap">{r.ticker}<OpenInChartsButton ticker={r.ticker} source="HARSI MTF Deciles" className="ml-1" testId={`hd-today-open-charts-${r.ticker}`} /></td>
                      <td className="text-right">{r.wRsi == null ? "—" : r.wRsi.toFixed(1)}</td>
                      <td className="text-right">{r.dRsi == null ? "—" : r.dRsi.toFixed(1)}</td>
                      <td className="text-right">{r.pos ? decLabel(todayMode, r.pos.w) : "—"}</td>
                      <td className="text-right">{r.pos ? decLabel(todayMode, r.pos.d) : "—"}</td>
                      {axes === "wd" && <>
                      <td className={`text-right ${r.wCol === 1 ? "text-emerald-400" : r.wCol === 0 ? "text-rose-400" : "text-muted-foreground"}`}>{colWord(r.wCol) ?? "—"}</td>
                      <td className={`text-right ${r.dCol === 1 ? "text-emerald-400" : r.dCol === 0 ? "text-rose-400" : "text-muted-foreground"}`}>{colWord(r.dCol) ?? "—"}</td>
                      <td className="pl-2 whitespace-nowrap" data-testid={`hd-today-setup-${r.ticker}`}>{r.setup ? <span className="text-amber-300">{r.setup} ({r.pullback?.barsAgo})</span> : <span className="text-muted-foreground">—</span>}</td>
                      </>}
                      <td className="text-right text-muted-foreground">{r.cell?.n ?? "—"}</td>
                      <td className="text-right">{r.avg != null ? pct(r.avg / 100) : "—"}</td>
                      <td className={`text-right ${Number.isFinite(r.excess) ? (r.excess >= 0 ? "text-emerald-400" : "text-rose-400") : "text-muted-foreground"}`}>{pct(r.excess)}</td>
                      <td className="text-right">{r.up != null ? `${r.up.toFixed(0)}%` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** Out-of-sample check: do the cells that looked good before the test date
 *  still look good after it? Spearman ρ of cell excess (train vs test) and the
 *  train's top / bottom cells (by shrunk excess) with their test results. */
function TrainTest({ result, hi, minN, horizon, events, modes, ax }: { result: DecileResult; hi: number; minN: number; horizon: string; events: "all" | "entries"; modes: DecileMode[]; ax: AxNames }) {
  const checks = modes.map((mode) => ({ mode, c: trainTestCheck(result, mode, hi, minN, 5, events) }));
  const ttCtx: HdCtx = { h: horizon, entries: events === "entries", ax };
  return (
    <div className="border border-border rounded p-2" data-testid="hd-traintest">
      <div className="text-[11px] font-mono mb-1">
        <span className="font-bold">Train → test</span>
        <span className="text-muted-foreground"> · cells chosen before {result.testStart}, scored from {result.testStart} on ({horizon}, excess vs each period's baseline, cells with ≥ {minN} obs in both{events === "entries" ? ", entry days only" : ""})</span>
      </div>
      <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${Math.max(1, checks.length)}, minmax(0, 1fr))` }}>
        {checks.map(({ mode, c }) => (
          <div key={mode} className="text-[10px] font-mono" data-testid={`hd-traintest-${mode}`}>
            <div className="mb-1">
              <span className="font-bold">{MODE_LABEL[mode]}</span>
              <span className="text-muted-foreground"> · rank correlation train vs test </span>
              <span className={Number.isFinite(c.rho) ? (c.rho > 0.3 ? "text-emerald-400" : c.rho < 0 ? "text-rose-400" : "text-amber-300") : "text-muted-foreground"} data-testid={`hd-rho-${mode}`}>
                ρ = {Number.isFinite(c.rho) ? c.rho.toFixed(2) : "—"}
              </span>
              <span className="text-muted-foreground"> over {c.nCells} cells</span>
            </div>
            <table className="w-full">
              <thead className="text-muted-foreground"><tr><th className="text-left align-bottom font-normal"><HdHead k="tt.cell" ctx={ttCtx} align="left" /></th>{(["tt.train", "tt.test", "tt.testN"] as const).map((k) => <th key={k} className="text-right align-bottom font-normal"><HdHead k={k} ctx={ttCtx} /></th>)}</tr></thead>
              <tbody>
                {c.top.map((r) => (
                  <tr key={`t${r.w}${r.d}`} className="border-t border-border/20">
                    <td>▲ {ax.r} {decLabel(mode, r.w)} × {ax.c} {decLabel(mode, r.d)}</td>
                    <td className="text-right">{pct(r.train)}</td>
                    <td className={`text-right ${r.test >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{pct(r.test)}</td>
                    <td className="text-right text-muted-foreground">{r.testN}</td>
                  </tr>
                ))}
                {c.bottom.map((r) => (
                  <tr key={`b${r.w}${r.d}`} className="border-t border-border/20">
                    <td>▼ {ax.r} {decLabel(mode, r.w)} × {ax.c} {decLabel(mode, r.d)}</td>
                    <td className="text-right">{pct(r.train)}</td>
                    <td className={`text-right ${r.test >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{pct(r.test)}</td>
                    <td className="text-right text-muted-foreground">{r.testN}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-1 text-muted-foreground">
              test excess: best 5 avg <span className={c.topTestAvg >= 0 ? "text-emerald-400" : "text-rose-400"}>{pct(c.topTestAvg)}</span>, worst 5 avg{" "}
              <span className={c.bottomTestAvg >= 0 ? "text-emerald-400" : "text-rose-400"}>{pct(c.bottomTestAvg)}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── CSV export ──────────────────────────────────────────────────────────────

const csvCell = (v: unknown) => {
  if (v == null || (typeof v === "number" && !Number.isFinite(v))) return "";
  const str = String(v);
  return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
};

function downloadCsv(name: string, header: string[], rows: unknown[][]) {
  // BOM so Excel reads the UTF-8 band labels ("60–70") correctly.
  const text = "﻿" + [header.join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const r6 = (v: number) => (Number.isFinite(v) ? +v.toFixed(6) : NaN);

/** Long format: mode, split, horizon, rows, columns (ALL = marginal / baseline) + stats. Column
 *  names follow the axes (weekly / daily on the default W×D run, as before). */
function downloadGridCsv(result: DecileResult, ax: AxNames) {
  const header = ["events", "decile_mode", "sample", "horizon", `${ax.row}_decile`, `${ax.col}_decile`, `${ax.row}_label`, `${ax.col}_label`, "n", "blocks", "avg_return", "median_return", "hit_rate", "baseline_avg", "excess", "shrunk_excess", "clustered_t", "p", "q", "naive_t"];
  const rows: unknown[][] = [];
  for (const ev of ["all", "entries"] as const)
  for (const mode of ["own", "fixed", "xs"] as DecileMode[])
    for (const sp of ["all", "train", "test"] as DecileSplit[]) {
      const g = (ev === "entries" ? result.entryGrids : result.grids)[mode][sp];
      result.horizons.forEach((h, hi) => {
        const base = g.baseline[hi];
        const line = (w: number | "ALL", d: number | "ALL", c: CellStat) => rows.push([
          ev === "entries" ? "entries_only" : "all_days", mode, sp, h, w === "ALL" ? "ALL" : w + 1, d === "ALL" ? "ALL" : d + 1,
          w === "ALL" ? "ALL" : decLabel(mode, w), d === "ALL" ? "ALL" : decLabel(mode, d),
          c.n, c.blocks, r6(c.mean), r6(c.median), r6(c.hit), r6(base.mean), r6(c.mean - base.mean), r6(c.shrunk), r6(c.tc), r6(c.p), r6(c.q), r6(c.t),
        ]);
        for (let w = 0; w < 10; w++) for (let d = 0; d < 10; d++) line(w, d, g.cells[hi][w][d]);
        for (let w = 0; w < 10; w++) line(w, "ALL", g.rows[hi][w]);
        for (let d = 0; d < 10; d++) line("ALL", d, g.cols[hi][d]);
        line("ALL", "ALL", base);
      });
    }
  downloadCsv(`harsi-mtf-deciles-grid-${result.axes === "wd" ? "" : `${result.axes}-`}${new Date().toISOString().slice(0, 10)}.csv`, header, rows);
}

function downloadTodayCsv(result: DecileResult, hi: number, horizon: string, minN: number, ax: AxNames) {
  const R = ax.row, C = ax.col;
  const header = ["ticker", "date", `${R}_rsi`, `${C}_rsi`, `own_${R}_decile`, `own_${C}_decile`, `own_cell_n`, `own_cell_avg_${horizon}`, `own_cell_excess_${horizon}`, `own_cell_q_${horizon}`, `fixed_${R}_band`, `fixed_${C}_band`, `fixed_cell_n`, `fixed_cell_avg_${horizon}`, `fixed_cell_excess_${horizon}`, `fixed_cell_q_${horizon}`, `peer_${R}_decile`, `peer_${C}_decile`, `peer_cell_n`, `peer_cell_avg_${horizon}`, `peer_cell_excess_${horizon}`, `peer_cell_q_${horizon}`, "weekly_candle", "daily_candle", "pullback_setup", "pullback_bars_ago"];
  const colTxt = (v: 0 | 1 | null | undefined) => (v === 1 ? "green" : v === 0 ? "red" : "");
  const rows = result.current.map((c) => {
    const part = (mode: DecileMode) => {
      const pos = c[mode];
      if (!pos) return ["", "", "", "", "", ""];
      const g = result.grids[mode].all;
      const cell = g.cells[hi][pos.w][pos.d], base = g.baseline[hi];
      const ok = cell.n >= minN;
      return [mode === "fixed" ? decLabel(mode, pos.w) : pos.w + 1, mode === "fixed" ? decLabel(mode, pos.d) : pos.d + 1, cell.n, ok ? r6(cell.mean) : "", ok ? r6(cell.mean - base.mean) : "", ok ? r6(cell.q) : ""];
    };
    return [c.ticker, c.date, c.wRsi == null ? "" : +c.wRsi.toFixed(2), c.dRsi == null ? "" : +c.dRsi.toFixed(2), ...part("own"), ...part("fixed"), ...part("xs"),
      colTxt(c.wCol), colTxt(c.dCol), c.pullback ? SETUP_SHORT[c.pullback.variant] : "", c.pullback ? c.pullback.barsAgo : ""];
  });
  downloadCsv(`harsi-mtf-deciles-today-${result.axes === "wd" ? "" : `${result.axes}-`}${horizon}-${new Date().toISOString().slice(0, 10)}.csv`, header, rows);
}
