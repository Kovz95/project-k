// /trend-template — Mark Minervini's Trend Template screen (docs/minervini-trend-template-plan.md P1).
// Which names, on the chosen frame, pass the 8 criteria — and for each name which
// criteria pass and which don't. Engine: lib/trendTemplate (shared with the Charts
// indicator, Universal Screener signal and alert). Scope: the shared group scope
// (workbook / Global groups / typed names / basket; Global starts blank).
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Play, Square, Download, ExternalLink, X } from "lucide-react";
import { ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid } from "recharts";
import { useChartTheme, themed, guardLine } from "@/lib/chartTheme";
import { fetchWorkbookTickers, type TickerMeta } from "@/lib/fetchWorkbookTickers";
import { useUniverse } from "@/lib/universeContext";
import { useGroupScope } from "@/lib/useGroupScope";
import { StrengthRankPanel } from "@/components/StrengthRankPanel";
import { inSelection, type ScopeRow } from "@/lib/groupScope";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { GroupBlankNote } from "@/components/GroupScopeSlot";
import { useBasketScope, BasketScopeSelect, BasketPriceOnlyNote } from "@/components/BasketScopeSelect";
import { useBasketOutsiders } from "@/lib/basketMembers";
import { forEachBounded, scopeTargets, sessionRows } from "@/lib/boundedRun";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { useTableSort } from "@/lib/useTableSort";
import { ColHead } from "@/components/ColHead";
import { SkippedNames } from "@/components/SkippedNames";
import { useWorkspaceState } from "@/lib/workspaceState";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import { AlertMeButton } from "@/components/AlertMeButton";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { CreateAlertButton } from "@/stock-alerts/viz/create-alert";
import { trendAlertPrefill } from "@/stock-alerts/viz/trend-prefill";
import { highestSeries, lowestSeries, smaSeries } from "@/lib/engine/charts";
import {
  TREND_FRAMES, TREND_TEMPLATE_DEFAULTS, toFrameBars, criterionHeader, criterionLabel,
  type CriterionId, type TrendFrame, type TrendTemplateParams,
} from "@/lib/trendTemplate";
import type { Hint } from "@/lib/hints/types";
import { fetchGlobalRs, gradeName, gradeMetricName, loadTrendBars, loadTrendMetricBars, rankScopeRs, type TrendRow } from "@/lib/trendTemplateScan";
import MetricChangeControl from "@/components/MetricChangeControl";
import { normalizeMetricParam, isPriceMetric } from "@shared/metricChange";
import { primeSignalMetric } from "@/lib/signalSeries";
import { Hinted } from "@/components/Hinted";
import { DirectionBadge, DIRECTION_HEADER, directionHint, directionSort, directionCsv, directionFilterColumn } from "@/components/DirectionBadge";
import { useAbsDirection, type DirCell } from "@/lib/useAbsDirection";

const CIDS: CriterionId[] = ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8"];
const SHORT: Record<CriterionId, string> = { c1: "C1", c2: "C2", c3: "C3", c4: "C4", c5: "C5", c6: "C6", c7: "C7", c8: "C8" };
const MAX_SESSION_ROWS = 1500;
const RENDER_CAP = 1500;
type Quick = "any" | "all" | "near" | "six";

const crit = (r: TrendRow, id: CriterionId) => r.grade.criteria.find((c) => c.id === id);
const passTxt = (p: boolean | null | undefined) => (p === true ? "pass" : p === false ? "fail" : "n/a");

// Column catalog (docs/plain-english-headers-plan.md §E6): ONE header + hover
// definition per column, frame/threshold-aware; feeds the <th> and the filter
// labels. Keys are the persisted sort/filter keys and never change. CSV headers
// stay as they are (§1.5).
/** `metric` set = graded on that metric (P11): 7 criteria, C8 not graded. */
interface TTCtx { frame: TrendFrame; params: TrendTemplateParams; metric?: string | null }
const totalOf = (metric?: string | null) => (metric ? 7 : 8);
const TT_HEAD: Record<string, (c: TTCtx) => { label: string; hint: Hint }> = {
  ticker: () => ({ label: "Ticker", hint: { does: "The name graded. Click the row for its checklist and chart." } }),
  name: () => ({ label: "Name", hint: { does: "Company name." } }),
  pass: (c) => (c.metric
    ? { label: "Criteria met (of 7)", hint: { does: `How many of C1–C7 pass on the latest bar of ${c.metric}.`, read: "C8 (relative strength) is a price-relative concept, so it isn't graded on a metric." } }
    : { label: "Criteria met (of 8)", hint: { does: "How many of the 8 criteria pass on the latest bar.", read: "Sorts 8/8 first, then by RS. n/7 = only 7 could be graded (e.g. no RS or too little history)." } }),
  // Absolute own-chart up/down (lib/directionColumns): today's nightly reading of the
  // name's PRICE chart, whatever frame or metric the screen graded.
  chart: () => ({ label: DIRECTION_HEADER, hint: directionHint() }),
  c1: (c) => ({ label: criterionHeader("c1", c.frame, c.params), hint: { does: `C1: ${criterionLabel("c1", c.frame)} (simple MAs).` } }),
  c2: (c) => ({ label: criterionHeader("c2", c.frame, c.params), hint: { does: `C2: ${criterionLabel("c2", c.frame)}.` } }),
  c3: (c) => ({ label: criterionHeader("c3", c.frame, c.params), hint: { does: `C3: the slow MA is higher than it was ${c.params.slopeMonths} month${c.params.slopeMonths === 1 ? "" : "s"} ago.`, read: "Minervini prefers at least 4–5 months of rise; see Months MA rising." } }),
  c4: (c) => ({ label: criterionHeader("c4", c.frame, c.params), hint: { does: `C4: ${criterionLabel("c4", c.frame)}.` } }),
  c5: (c) => ({ label: criterionHeader("c5", c.frame, c.params), hint: { does: `C5: ${criterionLabel("c5", c.frame)}.` } }),
  c6: (c) => ({ label: criterionHeader("c6", c.frame, c.params), hint: { does: `C6: price at least ${c.params.aboveLowPct}% above its 52-week low.` } }),
  c7: (c) => ({ label: criterionHeader("c7", c.frame, c.params), hint: { does: `C7: price no more than ${c.params.withinHighPct}% below its 52-week high.` } }),
  c8: (c) => ({ label: criterionHeader("c8", c.frame, c.params), hint: c.metric
    ? { does: "C8: not graded on a metric. Relative strength ranks PRICE returns against other names, a price-relative concept." }
    : { does: `C8: RS rating (1–99) of at least ${c.params.rsMin}.`, read: "Graded only as of today, so it is left out of Passing since." } }),
  rs: () => ({ label: "RS rating (1–99)", hint: { does: "RS rating used for C8: weighted 12-month return (40% on the last 3 months) ranked across the global universe nightly.", read: "ˢ = not in the global table, so ranked within this scope instead." } }),
  rsScope: () => ({ label: "RS within scope", hint: { does: "RS rating (1–99) ranked within this run's names only.", read: "Needs a wide scope (30+ names) to mean much." } }),
  aboveLow: () => ({ label: "% above 52w low", hint: { does: "How far price is above its 52-week low (intraday lows when available, else closes)." } }),
  belowHigh: () => ({ label: "% from 52w high", hint: { does: "Price vs its 52-week high: 0% = at the high, −10% = 10% below it.", read: "Always 0 or negative." } }),
  slope: (c) => ({ label: `${TREND_FRAMES[c.frame].slow}${c.frame === "daily" ? "d" : c.frame === "weekly" ? "w" : "mo"} MA change %`, hint: { does: `Change in the slow MA over the C3 window (${c.params.slopeMonths} month${c.params.slopeMonths === 1 ? "" : "s"}).` } }),
  months: () => ({ label: "Months MA rising", hint: { does: "Months in a row the slow MA has risen (month over month).", read: "Minervini's ideal is 4–5 or more." } }),
  since: () => ({ label: "Passing since", hint: { does: "First bar of the current unbroken run in which C1–C7 all pass.", read: "≤ = the run reaches back to the first gradeable bar, so it began at or before this date. Blank when C1–C7 don't all pass today." } }),
};

function ttColumns(ctx: TTCtx, dirOf: (t: string) => DirCell | null): FilterColumn<TrendRow>[] {
  const L = (k: string) => TT_HEAD[k](ctx).label;
  return [
    { key: "ticker", type: "text", label: L("ticker"), get: (r) => r.ticker },
    { key: "name", type: "text", label: L("name"), get: (r) => r.name },
    { key: "pass", type: "num", label: L("pass"), get: (r) => r.grade.passCount },
    directionFilterColumn<TrendRow>((r) => dirOf(r.ticker), "chart"),
    ...CIDS.map((id): FilterColumn<TrendRow> => ({ key: id, type: "cat", label: L(id), get: (r) => passTxt(crit(r, id)?.pass) })),
    { key: "rs", type: "num", label: L("rs"), get: (r) => r.grade.values.rs },
    { key: "rsScope", type: "num", label: L("rsScope"), get: (r) => r.rsScope ?? null },
    { key: "aboveLow", type: "num", label: L("aboveLow"), get: (r) => r.grade.values.pctAboveLow },
    { key: "belowHigh", type: "num", label: L("belowHigh"), get: (r) => r.grade.values.pctBelowHigh },
    { key: "slope", type: "num", label: L("slope"), get: (r) => r.grade.values.slowSlopePct },
    { key: "months", type: "num", label: L("months"), get: (r) => r.grade.values.monthsRising },
    { key: "since", type: "date", label: L("since"), get: (r) => r.grade.since },
  ];
}

const fmtPct = (v: number | null | undefined, dp = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(dp)}%`);

function Mark({ p, title }: { p: boolean | null | undefined; title: string }) {
  return (
    <span title={title} className={`inline-block w-4 text-center font-semibold ${p === true ? "text-emerald-400" : p === false ? "text-red-400" : "text-muted-foreground dark:text-muted-foreground/85"}`}>
      {p === true ? "✓" : p === false ? "✗" : "–"}
    </span>
  );
}

function PassBadge({ n, graded, total = 8 }: { n: number; graded: number; total?: number }) {
  const cls = n === total ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40" : n === total - 1 ? "bg-amber-500/15 text-amber-300 border-amber-500/40" : "bg-muted text-muted-foreground border-border";
  return <span className={`inline-flex items-center px-1.5 rounded border font-mono text-[11px] ${cls}`} title={graded < total ? `${graded} of ${total} could be graded` : undefined}>{n}/{graded < total ? graded : total}</span>;
}

export default function TrendTemplate() {
  const { universeTickers } = useUniverse();
  const [allTickers, setAllTickers] = useState<TickerMeta[]>([]);
  useEffect(() => { fetchWorkbookTickers().then(setAllTickers).catch(() => {}); }, []);
  const universeNarrowed = useMemo(
    () => (universeTickers ? allTickers.filter((t) => universeTickers.has(t.ticker)) : allTickers),
    [allTickers, universeTickers],
  );

  // ── Scope
  const group = useGroupScope(universeNarrowed as ScopeRow[], "tt");
  const basketScope = useBasketScope("reit-viz:basket-scope:trend-template");
  const basketOutside = useBasketOutsiders(basketScope.members, allTickers, group.pool);
  const basketExtras = useMemo(() => inSelection(basketOutside, group.selection), [basketOutside, group.selection]);
  const targets = useMemo(
    () => scopeTargets(group.rowsWithBasket(!!basketScope.members), { inScope: basketScope.inScope, manual: group.manual, extras: basketExtras }),
    [group.members, group.rowsWithBasket, group.manual, basketScope.members, basketScope.inScope, basketExtras],
  );

  const strengthTickers = useMemo(() => [...new Set(targets.map((t) => t.ticker))], [targets]);

  // ── Settings
  const [frame, setFrame] = useState<TrendFrame>("daily");
  const [params, setParams] = useState<TrendTemplateParams>(TREND_TEMPLATE_DEFAULTS);
  // Graded on price (default) or a metric's own trend (P11): "close" = price.
  const [metric, setMetric] = useState<string>("close");
  const metricSel = isPriceMetric(metric) ? null : metric;
  const setParam = (k: keyof TrendTemplateParams, v: number) => setParams((p) => ({ ...p, [k]: v }));

  // ── Run state
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [rows, setRows] = useState<TrendRow[]>([]);
  const [skipped, setSkipped] = useState<{ ticker: string; reason: string }[]>([]);
  const [ranFrame, setRanFrame] = useState<TrendFrame>("daily");
  const [ranScope, setRanScope] = useState(0);
  /** The metric the shown rows were graded on (null = price): 7 criteria instead of 8. */
  const [ranMetric, setRanMetric] = useState<string | null>(null);
  const total = totalOf(ranMetric);
  const runTokenRef = useRef(0);
  // Which RS the last run used for C8: the global nightly table, or the scope only.
  const [rsInfo, setRsInfo] = useState<{ global: boolean; count: number; asOf: string | null; fallback: number } | null>(null);
  const cancelRef = useRef(false);
  const [quick, setQuick] = useState<Quick>("any");
  const [openKey, setOpenKey] = useState<string | null>(null);
  useExpandedSync("trend-template", openKey, setOpenKey);

  const ttCtx = useMemo<TTCtx>(() => ({ frame: ranFrame, params, metric: ranMetric }), [ranFrame, params, ranMetric]);
  // Chart says: each graded name's own-chart up / down (absolute) — lib/useAbsDirection.
  const dirSymbols = useMemo(() => rows.map((r) => r.ticker), [rows]);
  const { get: dirOf } = useAbsDirection(dirSymbols);
  const ttCols = useMemo(() => ttColumns(ttCtx, dirOf), [ttCtx, dirOf]);
  const cf = useColumnFilters(ttCols, { persistKey: "trend-template" });
  const sort = useTableSort<TrendRow>("pass", "desc", "desc", "trend-template");

  // ── Persistence
  const serializeState = useCallback(() => ({
    groupScope: group.serialize(), frame, params, quick, colFilters: cf.filters,
    rows: sessionRows(rows, MAX_SESSION_ROWS), skipped, ranFrame, ranScope, rsInfo,
    ...(metricSel ? { metric: metricSel } : {}), ...(ranMetric ? { ranMetric } : {}),
  }), [group.serialize, frame, params, quick, cf.filters, rows, skipped, ranFrame, ranScope, rsInfo, metricSel, ranMetric]);
  const hydrateState = useCallback((s: any) => {
    if (!s || typeof s !== "object") return;
    if (s.groupScope) group.hydrate(s.groupScope);
    if (s.frame === "daily" || s.frame === "weekly" || s.frame === "monthly") setFrame(s.frame);
    if (s.params && typeof s.params === "object") setParams({ ...TREND_TEMPLATE_DEFAULTS, ...s.params });
    if (s.quick === "any" || s.quick === "all" || s.quick === "near" || s.quick === "six") setQuick(s.quick);
    if (s.colFilters !== undefined) cf.setAll(s.colFilters);
    if (Array.isArray(s.rows)) setRows(s.rows);
    if (Array.isArray(s.skipped)) setSkipped(s.skipped);
    if (s.ranFrame === "daily" || s.ranFrame === "weekly" || s.ranFrame === "monthly") setRanFrame(s.ranFrame);
    if (typeof s.ranScope === "number") setRanScope(s.ranScope);
    if (s.rsInfo && typeof s.rsInfo === "object") setRsInfo(s.rsInfo);
    // Older saves have neither: they were price runs.
    setMetric(normalizeMetricParam(s.metric));
    setRanMetric(typeof s.ranMetric === "string" && !isPriceMetric(s.ranMetric) ? s.ranMetric : null);
  }, [cf.setAll, group.hydrate]);
  useWorkspaceState("trend-template", serializeState, hydrateState);

  // ── Run: load + grade each name (bars dropped), then rank RS across the scope.
  const handleRun = useCallback(async () => {
    if (!targets.length) return;
    cancelRef.current = false;
    const token = ++runTokenRef.current;
    const m = metricSel;
    setRunning(true); setRows([]); setSkipped([]); setOpenKey(null);
    setProgress({ current: 0, total: targets.length });
    const out: (TrendRow | null)[] = new Array(targets.length).fill(null);
    const skip: { ticker: string; reason: string }[] = [];
    let done = 0;
    // A metric run batch-loads the metric for every name once (P11).
    if (m) await primeSignalMetric(targets.map((t) => t.ticker), m);
    await forEachBounded(targets.values(), async (t, i) => {
      try {
        const r = m ? await loadTrendMetricBars(t.ticker, m) : await loadTrendBars(t.ticker);
        if ("skip" in r) skip.push({ ticker: t.ticker, reason: r.skip });
        else out[i] = m ? gradeMetricName(t.ticker, t.ticker, t.name || t.ticker, r.bars, frame, params) : gradeName(t.ticker, t.ticker, t.name || t.ticker, r.bars, frame, params);
      } catch (e: any) { skip.push({ ticker: t.ticker, reason: e?.message || "error" }); }
      setProgress({ current: ++done, total: targets.length });
      if (done % 5 === 0) await new Promise((res) => setTimeout(res, 0));
    }, { isCancelled: () => cancelRef.current });
    const graded = out.filter((r): r is TrendRow => !!r);
    if (token !== runTokenRef.current) { setRunning(false); return; } // metric switched mid-run
    if (m) {
      // No RS on a metric: C8 stays ungraded.
      setRows(graded);
      setRsInfo(null);
    } else {
      const g = await fetchGlobalRs(frame);
      const ranked = rankScopeRs(graded, params, g?.ratings ?? null);
      setRows(ranked);
      setRsInfo({ global: !!g, count: g?.count ?? 0, asOf: g?.asOf ?? null, fallback: g ? ranked.filter((r) => r.rsSource === "scope").length : 0 });
    }
    setSkipped(skip);
    setRanFrame(frame);
    setRanMetric(m);
    setRanScope(graded.length);
    setRunning(false);
  }, [targets, frame, params, metricSel]);
  const onMetricChange = useCallback((next: string) => {
    const m = normalizeMetricParam(next);
    if (m === metric) return;
    runTokenRef.current++;
    cancelRef.current = true;
    setMetric(m);
    setRows([]); setSkipped([]); setOpenKey(null); setRanMetric(null);
  }, [metric]);

  // ── Display
  const quickRows = useMemo(() => rows.filter((r) => (
    quick === "all" ? r.grade.allPass : quick === "near" ? r.grade.passCount === total - 1 && r.grade.graded === total : quick === "six" ? r.grade.passCount >= total - 2 : true
  )), [rows, quick, total]);
  const filtered = useMemo(() => cf.apply(quickRows), [quickRows, cf.apply]);
  const sorted = useMemo(() => sort.apply(filtered, (r, key) => {
    if (key === "ticker") return r.ticker;
    if (key === "name") return r.name;
    if (key === "pass") return r.grade.passCount + (r.grade.allPass ? 0.5 : 0) + (r.grade.values.rs ?? 0) / 1000;
    if (key === "chart") return directionSort(dirOf(r.ticker));
    if ((CIDS as string[]).includes(key)) { const p = crit(r, key as CriterionId)?.pass; return p === true ? 1 : p === false ? 0 : null; }
    if (key === "rs") return r.grade.values.rs;
    if (key === "rsScope") return r.rsScope ?? null;
    if (key === "aboveLow") return r.grade.values.pctAboveLow;
    if (key === "belowHigh") return r.grade.values.pctBelowHigh;
    if (key === "slope") return r.grade.values.slowSlopePct;
    if (key === "months") return r.grade.values.monthsRising;
    if (key === "since") return r.grade.since;
    return null;
  }), [filtered, sort, dirOf]);

  const summary = useMemo(() => {
    const all = rows.filter((r) => r.grade.allPass).length;
    const near = rows.filter((r) => r.grade.passCount === total - 1 && r.grade.graded === total);
    const fails: Record<string, number> = {};
    for (const r of rows) for (const c of r.grade.criteria) if (c.pass === false) fails[c.id] = (fails[c.id] ?? 0) + 1;
    const nearMiss: Record<string, number> = {};
    for (const r of near) { const f = r.grade.criteria.find((c) => c.pass === false); if (f) nearMiss[f.id] = (nearMiss[f.id] ?? 0) + 1; }
    const top = Object.entries(fails).sort((a, b) => b[1] - a[1])[0];
    return { all, near: near.length, top, nearMiss };
  }, [rows, total]);

  const exportCsv = useCallback(() => {
    const head = ["Ticker", "Name", "Pass", "Graded", "chart_says", ...CIDS.map((c) => SHORT[c]), "RS (C8)", "RS source", "RS vs scope", "% above 52w low", "% from 52w high", "Slow MA slope %", "Months rising", "Passing since"];
    const lines = [head.join(",")];
    for (const r of sorted) {
      const v = r.grade.values;
      lines.push([r.ticker, `"${(r.name || "").replace(/"/g, "'")}"`, r.grade.passCount, r.grade.graded, `"${directionCsv(dirOf(r.ticker))}"`, ...CIDS.map((c) => passTxt(crit(r, c)?.pass)),
        v.rs ?? "", r.rsSource ?? "", r.rsScope ?? "", v.pctAboveLow?.toFixed(2) ?? "", v.pctBelowHigh?.toFixed(2) ?? "", v.slowSlopePct?.toFixed(3) ?? "", v.monthsRising ?? "", r.grade.since ?? ""].join(","));
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    a.download = `trend_template_${ranFrame}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }, [sorted, ranFrame, dirOf]);

  const spec = TREND_FRAMES[frame];
  const stale = rows.length > 0 && ranFrame !== frame;
  const th = (key: string, align: "left" | "right" | "center" = "left") => {
    const h = TT_HEAD[key](ttCtx);
    return (
      <th className={`px-1.5 py-1 font-medium text-${align} align-bottom`} key={key}>
        <ColHead label={h.label} hint={h.hint} hintId={`col-tt-${key}`} col={key} sort={sort} align={align} filter={<ColumnFilterButton cf={cf} columnKey={key} rows={quickRows} />} />
      </th>
    );
  };
  const numIn = (k: keyof TrendTemplateParams, label: string, min: number, max: number, suffix: string, title: string) => (
    <label className="flex items-center gap-1 text-[11px] text-muted-foreground" title={title}>
      {label}
      <input type="number" min={min} max={max} value={params[k]} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setParam(k, Math.min(max, Math.max(min, v))); }}
        className="h-6 w-14 px-1 text-[11px] font-mono bg-background border border-border rounded text-foreground" data-testid={`tt-param-${k}`} />
      {suffix}
    </label>
  );

  return (
    <div className="h-full overflow-y-auto" data-testid="trend-template-page">
      <div className="px-3 py-2 border-b border-border bg-card space-y-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-bold">Trend Template</span>
          <span className="text-[11px] text-muted-foreground">Mark Minervini's 8-point trend filter: which names pass, and which criteria they meet.</span>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center rounded border border-border overflow-hidden" data-testid="tt-frame">
            {(["daily", "weekly", "monthly"] as TrendFrame[]).map((f) => (
              <button key={f} onClick={() => setFrame(f)} data-testid={`tt-frame-${f}`}
                className={`px-2.5 py-0.5 text-[11px] font-mono border-r border-border last:border-r-0 ${frame === f ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent"}`}
                title={f === "monthly" ? "Scaled from the daily form (3 / 7 / 10 months); coarse, so treat as experimental" : `${TREND_FRAMES[f].fast} / ${TREND_FRAMES[f].mid} / ${TREND_FRAMES[f].slow}-bar MAs`}>
                {f === "monthly" ? "Monthly (exp.)" : TREND_FRAMES[f].label}
              </button>
            ))}
          </div>
          <span className="text-[10px] text-muted-foreground font-mono">MAs {spec.fast}/{spec.mid}/{spec.slow} · 52w = {spec.year} bars</span>
          {numIn("aboveLowPct", "≥", 0, 300, "% above 52w low", "C6: minimum % above the 52-week low (book: 30)")}
          {numIn("withinHighPct", "within", 1, 90, "% of 52w high", "C7: maximum % below the 52-week high (book: 25)")}
          {numIn("rsMin", "RS ≥", 1, 99, "", "C8: minimum RS rating (book: 70; ideal 80–90+)")}
          <span className="flex items-center gap-1 text-[10px] text-muted-foreground" data-testid="tt-metric-wrap">
            <Hinted id="tt-metric" span hint={{ does: "What the criteria grade: price (default, all 8) or a workbook metric's own trend, e.g. an estimate uptrend on FFO FY2.", read: "On a metric, C1–C7 use its MAs, slope and 52-week range, and a pass means 7 of 7. C8 relative strength is a price-relative concept, so it isn't graded.", note: "Quarterly / monthly series and series that reach zero or below are skipped. Alerts stay on price. Changing it clears the table." }}><span>Graded on</span></Hinted>
            <MetricChangeControl metric={metric} onChange={(v) => onMetricChange(v.metric)} testIdPrefix="tt-metric" hideChange disabled={running} />
          </span>
          {numIn("slopeMonths", "slow MA up", 1, 12, "mo", "C3: months the slow MA must have been rising (book: at least 1, ideally 4–5)")}
          <span className="ml-auto flex items-center gap-1.5">
            {running ? (
              <button onClick={() => { cancelRef.current = true; }} className="h-7 px-2.5 rounded border border-border text-xs flex items-center gap-1" data-testid="tt-stop"><Square className="w-3 h-3" /> Stop</button>
            ) : (
              <button onClick={handleRun} disabled={!targets.length} className="h-7 px-3 rounded bg-primary text-primary-foreground text-xs flex items-center gap-1 disabled:opacity-40" data-testid="tt-run"><Play className="w-3 h-3" /> Run on {targets.length.toLocaleString()}</button>
            )}
            {rows.length > 0 && <button onClick={exportCsv} className="h-7 px-2 rounded border border-border text-xs flex items-center gap-1" data-testid="tt-csv"><Download className="w-3 h-3" /> CSV</button>}
            <AlertMeButton
              screenId="trend-template"
              route="/trend-template"
              defaultName={`Trend Template · ${TREND_FRAMES[frame].label} · ${quick === "near" || quick === "six" ? "7+ of 8" : "all 8"}`}
              getSpec={() => {
                if (metricSel) return { error: "Alerts grade price (all 8 criteria). Set Graded on back to Price to save one." };
                if (!targets.length) return { error: "Nothing in scope: pick a group, add names or choose a basket." };
                const mode = quick === "near" || quick === "six" ? "near" : "all";
                return {
                  spec: { targets: targets.map((t) => ({ ticker: t.ticker, name: t.name })), frame, params, mode },
                  summary: `Every night: grade ${targets.length.toLocaleString()} name${targets.length === 1 ? "" : "s"} on ${TREND_FRAMES[frame].label.toLowerCase()} bars and report each one that newly passes ${mode === "near" ? "at least 7 of the 8" : "all 8"} Trend Template criteria (RS from the global nightly table).`,
                };
              }}
              getConfig={() => { const { rows: _r, skipped: _s, ...cfg } = serializeState() as any; return cfg; }}
              testIdPrefix="tt-alert"
            />
          </span>
        </div>
        <div className="flex items-start gap-3 flex-wrap">
          <div className="flex-1 min-w-[360px] max-w-[720px]"><GroupScopeControl scope={group} dailySessions={false} /></div>
          <div className="flex flex-col gap-1">
            <BasketScopeSelect scope={basketScope} className="h-6 w-[160px] text-[10px] font-mono" />
            <BasketPriceOnlyNote scope={basketScope} count={basketExtras.length} />
          </div>
        </div>
        {running && (
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground" data-testid="tt-progress">
            <Loader2 className="w-3 h-3 animate-spin" /> Grading {progress.current.toLocaleString()} / {progress.total.toLocaleString()}…
          </div>
        )}
      </div>

      {!running && rows.length === 0 && (group.isBlank && !basketScope.members ? <GroupBlankNote scope={group} /> : (
        <div className="py-10 text-center text-xs text-muted-foreground" data-testid="tt-empty">Pick a scope and press Run to grade {targets.length.toLocaleString()} name{targets.length === 1 ? "" : "s"} against the 8 criteria.</div>
      ))}

      {rows.length > 0 && (
        <div className="px-3 py-2 space-y-2">
          <div className="flex items-center gap-2 flex-wrap text-[11px]" data-testid="tt-run-summary">
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300" data-testid="tt-count-all">{summary.all} pass all {total}</span>
            <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300" data-testid="tt-count-near" title={Object.entries(summary.nearMiss).map(([k, v]) => `${criterionHeader(k as CriterionId, ranFrame, params)} misses ${v}`).join(" · ")}>
              {summary.near} at {total - 1} of {total}{summary.near ? ` (${Object.entries(summary.nearMiss).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${criterionHeader(k as CriterionId, ranFrame, params)} ×${v}`).join(", ")})` : ""}
            </span>
            {summary.top && <span className="px-2 py-0.5 rounded-full bg-muted text-muted-foreground" data-testid="tt-top-fail">most failed: {criterionHeader(summary.top[0] as CriterionId, ranFrame, params)} ({summary.top[1]} of {rows.length})</span>}
            {ranMetric ? (
              <span className="text-amber-300" data-testid="tt-metric-note">· {TREND_FRAMES[ranFrame].label} · graded on {ranMetric}: C1–C7 on its own trend (MAs, slope, 52-week range); C8 relative strength is a price-relative concept, so it isn't graded. A rising multiple is richening.</span>
            ) : rsInfo?.global ? (
              <span className="text-muted-foreground" data-testid="tt-rs-global">
                · {TREND_FRAMES[ranFrame].label} · RS ranked across the global universe ({rsInfo.count.toLocaleString()} names{rsInfo.asOf ? `, prices to ${rsInfo.asOf}` : ""})
                {rsInfo.fallback > 0 && <span className="text-amber-400"> · {rsInfo.fallback} name{rsInfo.fallback === 1 ? "" : "s"} not in that table use RS vs this scope (marked ˢ)</span>}
              </span>
            ) : (
              <>
                <span className="text-muted-foreground" data-testid="tt-rs-scope">· {TREND_FRAMES[ranFrame].label} · RS ranked within this scope ({ranScope.toLocaleString()} names) — the global nightly RS isn't available yet</span>
                {ranScope < 30 && <span className="text-amber-400" data-testid="tt-rs-small">RS needs a wider scope to mean much (under 30 names).</span>}
              </>
            )}
            {stale && <span className="text-amber-400" data-testid="tt-stale">Frame changed; press Run to regrade.</span>}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center rounded border border-border overflow-hidden text-[11px]" data-testid="tt-quick">
              {([["any", "All names"], ["all", `Pass all ${total}`], ["near", `${total - 1} of ${total}`], ["six", `${total - 2}+`]] as [Quick, string][]).map(([k, l]) => (
                <button key={k} onClick={() => setQuick(k)} data-testid={`tt-quick-${k}`} className={`px-2 py-0.5 border-r border-border last:border-r-0 ${quick === k ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/50"}`}>{l}</button>
              ))}
            </div>
            <ColumnFilterBar cf={cf} shown={filtered.length} total={quickRows.length} />
          </div>
          <div className="overflow-auto max-h-[70vh] rounded border border-border" data-scroll-table="">
            <table className="w-full text-xs" data-testid="tt-table">
              <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card border-b border-border">
                <tr className="text-muted-foreground">
                  {th("ticker")}
                  {th("name")}
                  {th("pass", "center")}
                  {th("chart")}
                  {CIDS.map((id) => th(id, "center"))}
                  {th("rs", "right")}
                  {th("rsScope", "right")}
                  {th("aboveLow", "right")}
                  {th("belowHigh", "right")}
                  {th("slope", "right")}
                  {th("months", "right")}
                  {th("since", "right")}
                </tr>
              </thead>
              <tbody>
                {sorted.slice(0, RENDER_CAP).map((r) => {
                  const open = openKey === r.key;
                  return (
                    <Fragment key={r.key}>
                      <tr className={`border-b border-border/30 cursor-pointer ${r.grade.allPass ? "bg-emerald-500/5 hover:bg-emerald-500/10" : `hover:bg-accent/30 ${open ? "bg-accent/40" : ""}`}`}
                        onClick={() => setOpenKey(open ? null : r.key)} data-testid={`tt-row-${r.key}`}>
                        <td className="px-1.5 py-1 font-mono font-semibold whitespace-nowrap">
                          <span className="text-muted-foreground text-[9px] mr-1">{open ? "▾" : "▸"}</span>{r.ticker}
                          <OpenInChartsButton ticker={r.ticker} source="Trend Template" className="ml-1.5"
                            testId={`tt-open-charts-${r.ticker}`} />
                          <CreateAlertButton prefill={trendAlertPrefill(r.ticker, ranFrame, params, ranMetric)} className="ml-1.5" testId={`tt-create-alert-${r.ticker}`} />
                        </td>
                        <td className="px-1.5 py-1 text-muted-foreground truncate max-w-[200px]" title={r.name}>{r.name}</td>
                        <td className="px-1.5 py-1 text-center"><PassBadge n={r.grade.passCount} graded={r.grade.graded} total={total} /></td>
                        <td className="px-1.5 py-1 text-left text-[11px]"><DirectionBadge cell={dirOf(r.ticker)} testId={`tt-chart-says-${r.ticker}`} /></td>
                        {CIDS.map((id) => { const c = crit(r, id); return <td key={id} className="px-1 py-1 text-center"><Mark p={c?.pass} title={c ? `${c.label}: ${c.detail}` : ""} /></td>; })}
                        <td className="px-1.5 py-1 text-right font-mono" title={r.rsSource === "scope" ? "Not in the global RS table: ranked within this scope" : r.rsSource === "global" ? "Global universe RS" : undefined}>
                          {r.grade.values.rs ?? "—"}{r.rsSource === "scope" && rsInfo?.global ? <sup className="text-amber-400">ˢ</sup> : null}
                        </td>
                        <td className="px-1.5 py-1 text-right font-mono text-muted-foreground">{r.rsScope ?? "—"}</td>
                        <td className="px-1.5 py-1 text-right font-mono">{fmtPct(r.grade.values.pctAboveLow, 1)}</td>
                        <td className="px-1.5 py-1 text-right font-mono">{fmtPct(r.grade.values.pctBelowHigh, 1)}</td>
                        <td className="px-1.5 py-1 text-right font-mono">{fmtPct(r.grade.values.slowSlopePct, 2)}</td>
                        <td className="px-1.5 py-1 text-right font-mono">{r.grade.values.monthsRising ?? "—"}</td>
                        <td className="px-1.5 py-1 text-right font-mono whitespace-nowrap" title={r.grade.since ? `${r.grade.barsPassing} bars${r.grade.sinceIsFloor ? " (at least: passing since the first gradeable bar)" : ""}` : undefined}>
                          {r.grade.since ? `${r.grade.sinceIsFloor ? "≤ " : ""}${r.grade.since}` : "—"}
                        </td>
                      </tr>
                      {open && (
                        <tr><td colSpan={18} className="p-0 border-b border-border/50"><TrendDetail row={r} frame={ranFrame} params={params} metric={ranMetric} onClose={() => setOpenKey(null)} /></td></tr>
                      )}
                    </Fragment>
                  );
                })}
                {sorted.length === 0 && <tr><td colSpan={18} className="py-6 text-center text-muted-foreground">No names match these filters.</td></tr>}
              </tbody>
            </table>
          </div>
          {sorted.length > RENDER_CAP && <div className="text-[10px] text-muted-foreground">Showing the first {RENDER_CAP.toLocaleString()} of {sorted.length.toLocaleString()} — narrow with the filters (CSV has all).</div>}
          <SkippedNames skipped={skipped} testId="tt-skipped" />
        </div>
      )}
      <StrengthRankPanel tickers={strengthTickers} />
    </div>
  );
}

/** Charts with the Trend Template pane (C1–C7 count) and the frame's three SMAs,
 *  computed on the frame (weekly / monthly resample on a daily chart). */
function openInCharts(ticker: string, frame: TrendFrame, params: TrendTemplateParams) {
  const f = TREND_FRAMES[frame];
  const freq = frame === "daily" ? "chart" : frame;
  sendConfigToCharts({
    ticker,
    label: `Trend Template · ${f.label}`,
    source: "research:trendtemplate",
    indicators: [
      { kind: "registry", id: "trendtpl", params: { frame: 0, aboveLow: params.aboveLowPct, withinHigh: params.withinHighPct, slopeMonths: params.slopeMonths }, freq },
      { kind: "ma", maType: "sma", period: f.fast, freq },
      { kind: "ma", maType: "sma", period: f.mid, freq },
      { kind: "ma", maType: "sma", period: f.slow, freq },
    ],
  });
}

/** Per-name checklist + mini chart (price, MAs, 52-week high / low). */
function TrendDetail({ row, frame, params, metric, onClose }: { row: TrendRow; frame: TrendFrame; params: TrendTemplateParams; metric?: string | null; onClose: () => void }) {
  const [data, setData] = useState<any[] | null>(null);
  const spec = TREND_FRAMES[frame];
  // Chart chrome per theme: dark keeps the original literals; data lines get guardLine.
  const ct = useChartTheme();
  const dark = ct.theme === "dark";
  const L = (c: string) => guardLine(c, ct.theme);
  const tick = { fontSize: 10, fill: dark ? "#a1a1aa" : ct.text };
  useEffect(() => {
    let live = true;
    (metric ? loadTrendMetricBars(row.ticker, metric) : loadTrendBars(row.ticker)).then((r) => {
      if (!live || "skip" in r) { if (live) setData([]); return; }
      const fb = toFrameBars(r.bars, frame);
      const closes = fb.map((b) => b.close);
      const f = smaSeries(closes, spec.fast), m = smaSeries(closes, spec.mid), s = smaSeries(closes, spec.slow);
      const keep = frame === "daily" ? 504 : frame === "weekly" ? 156 : 72;
      // The year's low and high (the engine's), from the lows and highs where the bars have them.
      const low52 = lowestSeries(fb.map((b) => b.low ?? b.close), spec.year), high52 = highestSeries(fb.map((b) => b.high ?? b.close), spec.year);
      const from = Math.max(0, fb.length - keep);
      const out: any[] = [];
      for (let i = from; i < fb.length; i++) {
        out.push({ t: fb[i].time, close: closes[i], fast: f[i], mid: m[i], slow: s[i], low52: low52[i], high52: high52[i] });
      }
      setData(out);
    }).catch(() => live && setData([]));
    return () => { live = false; };
  }, [row.ticker, frame, spec.fast, spec.mid, spec.slow, spec.year, metric]);
  const u = frame === "daily" ? "d" : frame === "weekly" ? "w" : "m";
  return (
    <div className="px-3 py-2 bg-background/60" data-testid={`tt-detail-${row.key}`} onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-2 mb-2">
        <span className="font-mono font-semibold text-xs">{row.ticker}</span>
        <span className="text-[11px] text-muted-foreground truncate">{row.name}</span>
        <PassBadge n={row.grade.passCount} graded={row.grade.graded} total={totalOf(metric)} />
        <span className="text-[10px] text-muted-foreground">as of {row.grade.asOf} · {TREND_FRAMES[frame].label}{metric ? ` · on ${metric}` : row.grade.usesHighLow ? "" : " · 52w high / low from closes"}</span>
        <span className="ml-auto flex items-center gap-2">
          <button className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground" onClick={() => openInCharts(row.ticker, frame, params)} data-testid="tt-open-charts"><ExternalLink className="w-3 h-3" /> Charts</button>
          <button className="text-muted-foreground hover:text-foreground" onClick={onClose} aria-label="Close" data-testid="tt-detail-close"><X className="w-3.5 h-3.5" /></button>
        </span>
      </div>
      <div className="grid gap-3" style={{ gridTemplateColumns: "minmax(300px, 1fr) minmax(0, 1.4fr)" }}>
        <table className="text-[11px] self-start" data-testid="tt-checklist">
          <tbody>
            {row.grade.criteria.map((c) => (
              <tr key={c.id} className="border-b border-border/30">
                <td className="py-1 pr-2 align-top"><Mark p={c.pass} title={passTxt(c.pass)} /></td>
                <td className="py-1 pr-2 align-top">
                  <div className="text-foreground">{SHORT[c.id]} · {c.label}</div>
                  <div className="text-[10px] text-muted-foreground">{c.detail}</div>
                </td>
                <td className="py-1 text-right align-top text-[10px] text-muted-foreground whitespace-nowrap">{c.threshold}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="h-[230px] min-w-0" data-testid="tt-mini-chart">
          {data === null ? <div className="h-full flex items-center justify-center text-[11px] text-muted-foreground"><Loader2 className="w-3 h-3 animate-spin mr-1" /> Loading…</div>
            : data.length === 0 ? <div className="h-full flex items-center justify-center text-[11px] text-muted-foreground">No chart data.</div>
            : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke={themed("rgba(255,255,255,0.05)", ct.theme)} vertical={false} />
                  <XAxis dataKey="t" tick={tick} minTickGap={40} />
                  <YAxis domain={["auto", "auto"]} tick={tick} width={48} />
                  <Tooltip contentStyle={{ background: dark ? "#18181b" : ct.tooltipBg, border: `1px solid ${dark ? "#3f3f46" : ct.tooltipBorder}`, fontSize: 11 }} formatter={(v: any, k: any) => [typeof v === "number" ? v.toFixed(2) : v, ({ close: "Close", fast: `${spec.fast}${u} MA`, mid: `${spec.mid}${u} MA`, slow: `${spec.slow}${u} MA`, low52: "52w low", high52: "52w high" } as any)[k] ?? k]} />
                  <Line dataKey="high52" stroke={L("#34d399")} strokeDasharray="3 3" strokeWidth={1} dot={false} isAnimationActive={false} />
                  <Line dataKey="low52" stroke={L("#f87171")} strokeDasharray="3 3" strokeWidth={1} dot={false} isAnimationActive={false} />
                  <Line dataKey="slow" stroke={L("#a78bfa")} strokeWidth={1.2} dot={false} isAnimationActive={false} />
                  <Line dataKey="mid" stroke={L("#60a5fa")} strokeWidth={1.2} dot={false} isAnimationActive={false} />
                  <Line dataKey="fast" stroke={L("#fbbf24")} strokeWidth={1.2} dot={false} isAnimationActive={false} />
                  <Line dataKey="close" stroke={dark ? "#e4e4e7" : ct.textStrong} strokeWidth={1.6} dot={false} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            )}
        </div>
      </div>
    </div>
  );
}
