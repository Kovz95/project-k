// Event Lab — "Drivers" family (/fundamental-drivers; docs/fundamental-drivers-plan.md
// Phases 2–3): which reported KPI moves this stock, and which way? One row per
// KPI × measure: the print-day reaction regressed on the KPI's reading at every
// print (level / QoQ / YoY / YoY acceleration / vs Street), ranked by |t|, with
// the slope per 1σ, r, R², Spearman ρ, the hit rate, the partial r beyond the
// headline surprise and what the latest print's reading alone implied. The
// group view pools the covered names of a scope after a within-ticker z of the
// KPI. Everything comes from lib/fundamentalDrivers (kernel + loader).
import { metricCoverageSymbols } from "@/lib/useMetricCoverage";
import { usePersistedExpanded } from "@/lib/usePersistedExpanded";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sendRerateToCharts } from "@/lib/chartIndicatorHandoff";
import { useQuery } from "@tanstack/react-query";
import { ScatterChart, Scatter, XAxis, YAxis, ZAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine, Cell } from "recharts";
import { useChartTheme } from "@/lib/chartTheme";
import { getTickers, type TickerMeta } from "@/lib/dataService";
import { useUniverse } from "@/lib/universeContext";
import { useBasketScope, BasketScopeSelect, BasketLeftOutNote } from "@/components/BasketScopeSelect";
import ClassificationFilters, { emptyClassFilters, serializeClassFilters, deserializeClassFilters, applyClassFilters, type ClassFilters } from "@/components/ClassificationFilters";
import { UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { fundamentalTickers } from "@/lib/fundamentalPeriods";
import { openTearSheet } from "@/lib/dataExplorerHandoff";
import { conceptSignalMetric } from "@/lib/fundamentalSignals";
import { driversHead, driversObsHeads, type DriversColCtx } from "@/lib/driversColumns";
import { Hinted } from "@/components/Hinted";
import "@/lib/hints/fundamentalDrivers"; // registers the drivers-ymetric-* hints
import MetricChangeControl from "@/components/MetricChangeControl";
import { metricView, fmtChange } from "@/lib/metricView";
import { normalizeMetricParam, parseChangeParam, type ChangeMode, type ChangeUnitLabel } from "@shared/metricChange";
import {
  computeDrivers, tickerRowsFor, loadDriverInputs, driverMeasureUnit,
  DRIVER_MEASURES, DRIVER_MEASURE_LABELS, DRIVER_HORIZONS, DRIVER_HORIZON_LABELS, DEFAULT_DRIVER_CFG, THIN_N,
  type DriverInputs, type DriverRow, type DriverMeasure, type DriverHorizon, type DriverCfg,
} from "@/lib/fundamentalDrivers";
import { Gauge, Loader2, Play, ChevronRight, ChevronDown, ExternalLink, LineChart as LineChartIcon, Megaphone } from "lucide-react";

type View = "ticker" | "group";
const BENCHMARKS = ["SPY", "XLRE", "RSP", "IWM"];
const PALETTE = ["#60a5fa", "#f472b6", "#34d399", "#fbbf24", "#a78bfa", "#fb923c", "#22d3ee", "#f87171", "#a3e635", "#e879f9"];

const num = (v: number | null | undefined, d = 2): string => (v == null || !Number.isFinite(v) ? "—" : v === Infinity ? "∞" : v.toFixed(d));
const signed = (v: number | null | undefined, d = 2, suffix = ""): string => (v == null || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(d)}${suffix}`);
const pct = (v: number | null | undefined, d = 1): string => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(d)}%`);
const signCls = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "text-muted-foreground" : v > 0 ? "text-green-800 dark:text-green-400" : v < 0 ? "text-red-400" : "");
const tCls = (t: number | null | undefined) => (t == null || !Number.isFinite(t) ? "" : Math.abs(t) >= 3 ? "font-bold" : Math.abs(t) >= 2 ? "font-semibold" : "text-muted-foreground");
const rowKey = (r: DriverRow) => `${r.ticker ?? "*"}|${r.concept}|${r.measure}`;

interface Saved {
  view: View; ticker: string; classFilters: ReturnType<typeof serializeClassFilters>; search: string; manualTickers: string[];
  measure: DriverMeasure | "best"; horizon: DriverHorizon; excess: boolean; benchmark: string; control: boolean; minN: number;
  /** "Reaction measured on" metric (docs/metric-expansion-partial-plan.md P2): saved only off price. */
  metric?: string; changeMode?: ChangeMode;
}

/** y formatter: the old "+1.23%" on price, the metric's unit otherwise. */
const yFmtOf = (unit: ChangeUnitLabel | null) => (v: number | null | undefined, d = 2): string => (unit == null ? signed(v, d, "%") : fmtChange(v, unit, d));

export default function DriversFamily({ initialTicker, onOpenEarnings }: { initialTicker?: string; onOpenEarnings?: (ticker: string) => void }) {
  const { data: allTickers = [] } = useQuery({ queryKey: ["/api/tickers"], queryFn: () => getTickers() });
  const { data: covered } = useQuery({ queryKey: ["fundamental-tickers"], queryFn: () => fundamentalTickers() });
  const { universeTickers } = useUniverse();
  const universeNarrowed = useMemo(() => (universeTickers ? allTickers.filter((t: TickerMeta) => universeTickers.has(t.ticker)) : allTickers) as TickerMeta[], [allTickers, universeTickers]);
  const coveredList = useMemo(() => universeNarrowed.filter((t) => covered?.has(t.ticker.toUpperCase())), [universeNarrowed, covered]);

  // ── config ──
  const [view, setView] = useState<View>("ticker");
  const [ticker, setTicker] = useState(initialTicker ?? "");
  const [classFilters, setClassFilters] = useState<ClassFilters>(emptyClassFilters);
  const [search, setSearch] = useState("");
  const [manualTickers, setManualTickers] = useState<Set<string>>(new Set());
  const basketScope = useBasketScope("reit-viz:basket-scope:fundamental-drivers");
  const [measure, setMeasure] = useState<DriverMeasure | "best">(DEFAULT_DRIVER_CFG.measure);
  const [horizon, setHorizon] = useState<DriverHorizon>(DEFAULT_DRIVER_CFG.horizon);
  const [excess, setExcess] = useState(false);
  const [benchmark, setBenchmark] = useState("SPY");
  const [control, setControl] = useState(true);
  const [minN, setMinN] = useState(DEFAULT_DRIVER_CFG.minN);
  // Reaction measured on (P2): price by default; a metric makes y its change across the print.
  const [yMetric, setYMetric] = useState("close");
  const [yChange, setYChange] = useState<ChangeMode | undefined>(undefined);
  const yView = useMemo(() => metricView(yMetric, yChange), [yMetric, yChange]);
  const yIsM = !yView.isPrice;
  const yKey = yIsM ? `${yView.metric}|${yView.mode}` : "";
  useEffect(() => { if (initialTicker) { setTicker(initialTicker); setView("ticker"); } }, [initialTicker]);
  // Tear-sheet hand-off (sessionStorage, consumed once): the hash router keeps no query string.
  // Declared before useWorkspaceTab so it runs first; the restore below then leaves the ticker alone.
  const handoffRef = useRef<string | null>(null);
  useEffect(() => {
    try {
      const t = sessionStorage.getItem("reit-viz:drivers-ticker");
      if (t) { sessionStorage.removeItem("reit-viz:drivers-ticker"); handoffRef.current = t.toUpperCase(); setTicker(t.toUpperCase()); setView("ticker"); }
    } catch { /* storage unavailable */ }
  }, []);
  useEffect(() => { if (!ticker && coveredList.length) setTicker(coveredList[0].ticker); }, [ticker, coveredList]);

  const scopedAll = useMemo(
    () => applyClassFilters(universeNarrowed as any[], classFilters, search, manualTickers).filter((t: TickerMeta) => basketScope.inScope(t.ticker)) as TickerMeta[],
    [universeNarrowed, classFilters, search, manualTickers, basketScope.members],
  );
  const scopedCovered = useMemo(() => scopedAll.filter((t) => covered?.has(t.ticker.toUpperCase())), [scopedAll, covered]);
  const targets = useMemo(() => (view === "ticker" ? (ticker ? [ticker] : []) : scopedCovered.map((t) => t.ticker)), [view, ticker, scopedCovered]);

  // ── workspace (config only — never the result) ──
  const serialize = useCallback((): Saved => ({ view, ticker, classFilters: serializeClassFilters(classFilters), search, manualTickers: [...manualTickers], measure, horizon, excess, benchmark, control, minN,
    ...(yMetric !== "close" ? { metric: yMetric, ...(yChange ? { changeMode: yChange } : {}) } : {}) }), [view, ticker, classFilters, search, manualTickers, measure, horizon, excess, benchmark, control, minN, yMetric, yChange]);
  const restore = useCallback((s: Partial<Saved> | null) => {
    if (!s) return;
    if ((s.view === "ticker" || s.view === "group") && !handoffRef.current) setView(s.view);
    if (typeof s.ticker === "string" && !initialTicker && !handoffRef.current) setTicker(s.ticker);
    if (s.classFilters && typeof s.classFilters === "object") setClassFilters(deserializeClassFilters(s.classFilters as any));
    if (typeof s.search === "string") setSearch(s.search);
    if (Array.isArray(s.manualTickers)) setManualTickers(new Set(s.manualTickers));
    if (s.measure === "best" || DRIVER_MEASURES.includes(s.measure as DriverMeasure)) setMeasure(s.measure!);
    if (DRIVER_HORIZONS.includes(s.horizon as DriverHorizon)) setHorizon(s.horizon!);
    if (typeof s.excess === "boolean") setExcess(s.excess);
    if (typeof s.benchmark === "string" && s.benchmark) setBenchmark(s.benchmark);
    if (typeof s.control === "boolean") setControl(s.control);
    if (typeof s.minN === "number" && s.minN >= 3) setMinN(s.minN);
    setYMetric(normalizeMetricParam(s.metric));
    setYChange(parseChangeParam(s.changeMode));
  }, [initialTicker]);
  useWorkspaceTab("event-lab-drivers", serialize, restore);

  // ── run ──
  const [inputs, setInputs] = useState<DriverInputs | null>(null);
  const [loadedFor, setLoadedFor] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const cancelRef = useRef({ current: false });
  // The run is tagged by this key (a metric measure adds a suffix; price keys are unchanged), so a
  // measure switch hides the old result at once and an in-flight run for the old measure is dropped.
  const runKey = `${targets.join(",")}|${benchmark}${yKey ? `|m:${yKey}` : ""}`;
  const run = useCallback(async () => {
    if (!targets.length) { setErr(view === "ticker" ? "Pick a company with uploaded fundamentals." : "No covered company in the scope."); return; }
    cancelRef.current = { current: false };
    setLoading(true); setErr(null); setProgress([0, targets.length]);
    try {
      const r = await loadDriverInputs(targets, { benchmark, onProgress: (d, t) => setProgress([d, t]), cancel: cancelRef.current, ...(yIsM ? { measure: { metric: yView.metric, mode: yView.mode } } : {}) });
      setInputs(r); setLoadedFor(runKey);
      if (!r.tickers.length) setErr(r.skipped.map((s) => `${s.ticker}: ${s.reason}`).join(" · ") || "Nothing to analyse.");
    } catch (e: any) { setErr(String(e?.message ?? e)); }
    finally { setLoading(false); setProgress(null); }
  }, [targets, benchmark, runKey, view, yIsM, yView]);
  // A single-name view runs itself on pick (one company is cheap); the group view waits for Run.
  useEffect(() => { if (view === "ticker" && ticker && covered?.has(ticker.toUpperCase()) && loadedFor !== runKey && !loading) void run(); }, [view, ticker, covered, runKey, loadedFor, loading, run]);

  // On a metric the open gap (price opens) and the excess vs a benchmark (a price move) don't apply.
  const effHorizon: DriverHorizon = yIsM && horizon === "gap" ? "react" : horizon;
  const effExcess = excess && !yIsM;
  const cfg = useMemo<DriverCfg>(() => ({ measure, horizon: effHorizon, excess: effExcess, control, minN, pooled: view === "group" }), [measure, effHorizon, effExcess, control, minN, view]);
  const result = useMemo(() => (inputs && loadedFor === runKey ? computeDrivers(inputs, cfg) : null), [inputs, loadedFor, runKey, cfg]);
  const stale = !!inputs && loadedFor !== runKey;
  // The RUN's measure (headers / units): shown results always match runKey, so this is the control's metric.
  const runM = result ? inputs?.measure ?? null : null;
  const yFmt = useMemo(() => yFmtOf(runM ? runM.unit : null), [runM]);

  // ── table ──
  // Headers / filter labels / hover text: lib/driversColumns (plan §D11). Keys never change
  // (the t-stat column sorts on `abst` but filters on the signed `t`).
  const yLabel = runM ? `${runM.metric} change to ${DRIVER_HORIZON_LABELS[effHorizon]}` : `${DRIVER_HORIZON_LABELS[effHorizon]}${effExcess ? ` excess vs ${inputs?.benchmark ?? benchmark}` : ""}`;
  const colCtx = useMemo<DriversColCtx>(() => ({ y: yLabel, pooled: view === "group", ...(runM ? { metric: runM.metric, unit: runM.unit } : {}) }), [yLabel, view, runM]);
  const dh = useCallback((k: string) => driversHead(k, colCtx), [colCtx]);
  const cols = useMemo<FilterColumn<DriverRow>[]>(() => [
    { key: "label", type: "text", label: dh("label").filterLabel, get: (r) => r.label },
    { key: "group", type: "cat", label: dh("group").filterLabel, get: (r) => r.group },
    { key: "measure", type: "cat", label: dh("measure").filterLabel, get: (r) => DRIVER_MEASURE_LABELS[r.measure] },
    { key: "names", type: "num", label: dh("names").filterLabel, get: (r) => r.names },
    { key: "n", type: "num", label: dh("n").filterLabel, get: (r) => r.n },
    { key: "sign", type: "cat", label: dh("sign").filterLabel, get: (r) => (r.slope == null ? "—" : r.slope > 0 ? "▲ up" : "▼ down") },
    { key: "slope", type: "num", label: dh("slope").filterLabel, get: (r) => r.slope },
    { key: "r", type: "num", label: dh("r").filterLabel, get: (r) => r.r },
    { key: "r2", type: "num", label: dh("r2").filterLabel, get: (r) => r.r2 },
    { key: "t", type: "num", label: dh("t").filterLabel, get: (r) => r.t },
    { key: "abst", type: "num", label: dh("abst").filterLabel, get: (r) => (r.t == null ? null : Math.abs(r.t)) },
    { key: "rho", type: "num", label: dh("rho").filterLabel, get: (r) => r.rho },
    { key: "hit", type: "num", label: dh("hit").filterLabel, get: (r) => (r.hit == null ? null : r.hit * 100) },
    { key: "partialR", type: "num", label: dh("partialR").filterLabel, get: (r) => r.partialR },
    { key: "latestX", type: "num", label: dh("latestX").filterLabel, get: (r) => r.latest?.x ?? null },
    { key: "latestZ", type: "num", label: dh("latestZ").filterLabel, get: (r) => r.latest?.z ?? null },
    { key: "implied", type: "num", label: dh("implied").filterLabel, get: (r) => r.latest?.implied ?? null },
  ], [dh]);
  const cf = useColumnFilters(cols, { persistKey: "drivers-rows" });
  const sort = useTableSort<DriverRow>("abst", "desc", "desc", "drivers-rows");
  const rows = result?.rows ?? [];
  const shown = useMemo(() => sort.apply(cf.apply(rows), (r, k) => { const c = cols.find((x) => x.key === k); const v = c ? c.get(r) : null; return typeof v === "number" || typeof v === "string" || v == null ? (v as any) : String(v); }), [rows, cf, sort, cols]);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [expanded, setExpanded] = usePersistedExpanded<Set<string>>("drivers", new Set<string>());
  const selected = useMemo(() => rows.find((r) => rowKey(r) === selectedKey) ?? shown[0] ?? null, [rows, shown, selectedKey]);
  useEffect(() => { setSelectedKey(null); setExpanded(new Set()); }, [runKey, view]);
  const subRows = useCallback((r: DriverRow) => (inputs ? tickerRowsFor(inputs, r.concept, r.measure, cfg) : []), [inputs, cfg]);

  const openCharts = useCallback((t: string, metric: string) => {
    sendRerateToCharts(t, metric, 1260, "Event Lab · Drivers");
  }, []);

  const noBench = excess && inputs && !inputs.benchmark;

  return (
    <div className="h-full overflow-y-auto p-3 space-y-3" data-testid="drivers-root">
      {/* ── controls ── */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="flex items-center rounded border border-border overflow-hidden">
          {(["ticker", "group"] as View[]).map((v) => (
            <button key={v} type="button" onClick={() => setView(v)} data-testid={`drivers-view-${v}`}
              className={`px-2.5 py-1 ${view === v ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"}`}>{v === "ticker" ? "Ticker" : "Group"}</button>
          ))}
        </div>
        {view === "ticker" ? (
          <div className="w-64"><UnifiedTickerPicker tickers={coveredList} value={ticker} onChange={(t) => { setTicker(t.toUpperCase()); }} label="" placeholder="Company with uploaded fundamentals…" testId="drivers-ticker" allowYahoo={false} /></div>
        ) : (
          <>
            <ClassificationFilters filters={classFilters} onFiltersChange={setClassFilters} search={search} onSearchChange={setSearch} manualTickers={manualTickers} onManualTickersChange={setManualTickers} filteredCount={scopedAll.length} totalCount={universeNarrowed.length} />
            <BasketScopeSelect scope={basketScope} />
            <BasketLeftOutNote scope={basketScope} />
            <span className="text-muted-foreground" data-testid="drivers-scope-count" title="Only companies with uploaded fundamentals take part">{scopedCovered.length} covered of {scopedAll.length} in scope</span>
          </>
        )}
        <Select value={measure} onValueChange={(v) => setMeasure(v as DriverMeasure | "best")}>
          <SelectTrigger className="h-7 w-44 text-xs" data-testid="drivers-measure"><SelectValue /></SelectTrigger>
          <SelectContent>
            {DRIVER_MEASURES.map((m) => <SelectItem key={m} value={m} className="text-xs">{DRIVER_MEASURE_LABELS[m]}</SelectItem>)}
            <SelectItem value="best" className="text-xs">Best per KPI</SelectItem>
          </SelectContent>
        </Select>
        <Select value={horizon} onValueChange={(v) => setHorizon(v as DriverHorizon)}>
          <SelectTrigger className="h-7 w-36 text-xs" data-testid="drivers-horizon"><SelectValue /></SelectTrigger>
          <SelectContent>{DRIVER_HORIZONS.map((h) => <SelectItem key={h} value={h} className="text-xs" disabled={yIsM && h === "gap"}>{DRIVER_HORIZON_LABELS[h]}{yIsM && h === "gap" ? " (price only)" : ""}</SelectItem>)}</SelectContent>
        </Select>
        {/* Reaction measured on (docs/metric-expansion-partial-plan.md P2): price by default. */}
        <span className="flex items-center gap-1" data-testid="drivers-ymetric-wrap">
          <Hinted id="drivers-ymetric" span><span className="text-muted-foreground">Reaction measured on</span></Hinted>
          <MetricChangeControl
            metric={yMetric}
            changeMode={yChange}
            onChange={(v) => {
              const m = normalizeMetricParam(v.metric);
              if (m === yMetric && v.changeMode === yChange) return;
              setYMetric(m); setYChange(v.changeMode);
              if (m !== "close" && horizon === "gap") setHorizon("react");
            }}
            pickerProps={{ symbols: view === "ticker" ? metricCoverageSymbols(ticker) : undefined }}
            testIdPrefix="drivers-ymetric"
          />
        </span>
        <label className={`flex items-center gap-1 ${yIsM ? "opacity-50" : "cursor-pointer"}`} title={yIsM ? "Off on a metric: a metric's change minus a benchmark's price move is not meaningful." : "Reaction net of the benchmark's move over the same bars"}>
          <input type="checkbox" checked={effExcess} disabled={yIsM} onChange={(e) => setExcess(e.target.checked)} data-testid="drivers-excess" /> Excess vs
        </label>
        <Select value={benchmark} onValueChange={setBenchmark} disabled={yIsM}>
          <SelectTrigger className="h-7 w-24 text-xs" data-testid="drivers-benchmark"><SelectValue /></SelectTrigger>
          <SelectContent>{BENCHMARKS.map((b) => <SelectItem key={b} value={b} className="text-xs">{b}</SelectItem>)}</SelectContent>
        </Select>
        <label className="flex items-center gap-1 cursor-pointer" title="Partial r: the KPI's correlation with the reaction after the headline surprise (FFO/share vs Street, else EPS) is taken out of both">
          <input type="checkbox" checked={control} onChange={(e) => setControl(e.target.checked)} data-testid="drivers-control" /> Beyond headline
        </label>
        <label className="flex items-center gap-1" title="Rows need at least this many prints">
          Min prints <input type="number" min={3} max={40} value={minN} onChange={(e) => setMinN(Math.max(3, Number(e.target.value) || 3))} className="h-7 w-14 rounded border border-border bg-background px-1 text-xs" data-testid="drivers-minn" />
        </label>
        <Button size="sm" className="h-7 px-2 text-xs" onClick={() => void run()} disabled={loading || !targets.length} data-testid="drivers-run">
          {loading ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <Play className="w-3 h-3 mr-1" />}{loading && progress ? `${progress[0]}/${progress[1]}` : stale ? "Re-run" : "Run"}
        </Button>
        {loading && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => { cancelRef.current.current = true; }}>Cancel</Button>}
      </div>

      {/* ── header note ── */}
      {err && <div className="text-xs text-amber-400" data-testid="drivers-error">{err}</div>}
      {result && (
        <div className="text-[11px] text-muted-foreground flex flex-wrap gap-x-3" data-testid="drivers-note">
          <span><Gauge className="inline w-3 h-3 mr-1" />{view === "ticker" ? inputs!.tickers.map((t) => t.ticker).join(", ") : `${inputs!.tickers.length} names pooled (within-ticker z)`}</span>
          <span>{result.prints} prints {result.firstPrint?.slice(0, 7)} → {result.lastPrint?.slice(0, 7)}</span>
          <span data-testid="drivers-y-label">y = {yLabel}{runM ? ` (${runM.unit === "%" ? "% change" : runM.unit ? `level change, ${runM.unit}` : "level change"}; value before the print → after)` : ""}</span>
          <span title="At |t| ≥ 2 a null world still produces about 5 % of rows">{result.rows.length} rows · ~{result.expectedFalse.toFixed(1)} expected at |t| ≥ 2 by chance</span>
          {inputs!.skipped.length > 0 && <span className="text-amber-400" title={inputs!.skipped.map((s) => `${s.ticker}: ${s.reason}`).join("\n")}>{inputs!.skipped.length} skipped</span>}
          {noBench && <span className="text-amber-400">benchmark {benchmark} has no prices — showing raw reactions</span>}
          {stale && <span className="text-amber-400">scope changed — re-run</span>}
        </div>
      )}

      {/* ── table + detail ── */}
      {result && (
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px] gap-3">
          <div className="min-w-0">
            <ColumnFilterBar cf={cf} shown={shown.length} total={rows.length} />
            <div className="overflow-auto border border-border rounded max-h-[70vh]">
              <table className="w-full text-xs border-collapse" data-testid="drivers-table">
                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card"><tr className="text-left text-muted-foreground border-b border-border">
                  {view === "group" && <th className="w-5" />}
                  {["label", "group", "measure", ...(view === "group" ? ["names"] : []), "n", "sign", "slope", "r", "r2", "t", "rho", "hit", ...(view === "ticker" && control ? ["partialR"] : []), "latestX", "latestZ", "implied"].map((k) => {
                    const h = dh(k);
                    return (
                      <th key={k} className="py-1 px-2 font-medium align-bottom"><SortHeader label={<span className="inline-block whitespace-normal leading-tight max-w-[7rem]">{h.label}</span>} columnKey={k === "t" ? "abst" : k} sort={sort} hint={h.hint} hintId={h.hintId} filter={<ColumnFilterButton cf={cf} columnKey={k} rows={rows} />} /></th>
                    );
                  })}
                  <th className="py-1 px-2" />
                </tr></thead>
                <tbody>
                  {shown.map((r) => {
                    const k = rowKey(r);
                    const sel = selected ? rowKey(selected) === k : false;
                    const open = expanded.has(k);
                    const unit = driverMeasureUnit(r.concept, r.measure);
                    return [
                      <tr key={k} className={`border-b border-border/40 cursor-pointer ${sel ? "bg-primary/10" : "hover:bg-muted/30"}`} onClick={() => setSelectedKey(k)} data-testid={`drivers-row-${r.concept}-${r.measure}`}>
                        {view === "group" && (
                          <td className="py-1 pl-1" onClick={(e) => { e.stopPropagation(); setExpanded((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; }); }} data-testid={`drivers-expand-${r.concept}`}>
                            {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                          </td>
                        )}
                        <td className="py-1 px-2 font-semibold whitespace-nowrap">{r.label}</td>
                        <td className="py-1 px-2 text-muted-foreground whitespace-nowrap">{r.group}</td>
                        <td className="py-1 px-2 text-muted-foreground whitespace-nowrap">{DRIVER_MEASURE_LABELS[r.measure]}</td>
                        {view === "group" && <td className="py-1 px-2">{r.names}</td>}
                        <td className="py-1 px-2">{r.n}{r.thin && <span className="ml-1 text-[9px] text-amber-400" title={`fewer than ${THIN_N} prints`}>thin</span>}</td>
                        <td className={`py-1 px-2 ${signCls(r.slope)}`} title={r.slope == null ? "" : r.slope > 0 ? "a higher reading went with a higher reaction" : "a higher reading went with a lower reaction"}>{r.slope == null ? "—" : r.slope > 0 ? "▲" : "▼"}</td>
                        <td className={`py-1 px-2 ${signCls(r.slope)}`} title={runM ? `${runM.metric} change (${runM.unit || "units"}) per +1σ of ${r.label} ${DRIVER_MEASURE_LABELS[r.measure]}` : `reaction % per +1σ of ${r.label} ${DRIVER_MEASURE_LABELS[r.measure]}`} data-testid={`drivers-slope-${r.concept}-${r.measure}`}>{signed(r.slope, 2)}</td>
                        <td className={`py-1 px-2 ${signCls(r.r)}`}>{signed(r.r, 2)}</td>
                        <td className="py-1 px-2">{num(r.r2, 2)}</td>
                        <td className={`py-1 px-2 ${tCls(r.t)} ${signCls(r.t)}`}>{signed(r.t, 2)}</td>
                        <td className={`py-1 px-2 ${signCls(r.rho)}`}>{signed(r.rho, 2)}</td>
                        <td className="py-1 px-2">{pct(r.hit, 0)}</td>
                        {view === "ticker" && control && <td className={`py-1 px-2 ${signCls(r.partialR)}`} title="r after the headline surprise is taken out of both (needs ≥ 8 prints with a surprise)">{signed(r.partialR, 2)}</td>}
                        <td className="py-1 px-2 whitespace-nowrap" title={r.latest ? `${r.latest.ticker} ${r.latest.period || r.latest.reportDate}` : ""}>{r.latest ? `${signed(r.latest.x, 2, ` ${unit}`)}${r.latest.period ? ` · ${r.latest.period}` : ""}` : "—"}</td>
                        <td className={`py-1 px-2 ${signCls(r.latest?.z)}`}>{signed(r.latest?.z, 1)}</td>
                        <td className={`py-1 px-2 ${signCls(r.latest?.implied)}`} title="the fitted reaction a + b·x for the latest print's reading">{yFmt(r.latest?.implied)}</td>
                        <td className="py-1 px-1 whitespace-nowrap">
                          {r.ticker && (
                            <>
                              <button type="button" className="text-muted-foreground hover:text-foreground mr-1" title="Open in Data Explorer" onClick={(e) => { e.stopPropagation(); openTearSheet(r.ticker!); window.location.hash = "#/data-explorer"; }} data-testid="drivers-open-dx"><ExternalLink className="w-3 h-3" /></button>
                              {r.measure !== "street" && <button type="button" className="text-muted-foreground hover:text-foreground mr-1" title="Plot this series on Charts" onClick={(e) => { e.stopPropagation(); openCharts(r.ticker!, conceptSignalMetric(r.concept, r.measure === "accel" ? "yoy_accel" : r.measure as "level" | "qoq" | "yoy")); }} data-testid="drivers-open-charts"><LineChartIcon className="w-3 h-3" /></button>}
                              {onOpenEarnings && <button type="button" className="text-muted-foreground hover:text-foreground" title="Open in the Earnings tab" onClick={(e) => { e.stopPropagation(); onOpenEarnings(r.ticker!); }} data-testid="drivers-open-earnings"><Megaphone className="w-3 h-3" /></button>}
                            </>
                          )}
                        </td>
                      </tr>,
                      ...(open ? subRows(r).map((s) => (
                        <tr key={`${k}|${s.ticker}`} className="border-b border-border/30 bg-muted/10 text-muted-foreground cursor-pointer hover:bg-muted/30" onClick={() => setSelectedKey(rowKey(s))} data-testid={`drivers-sub-${r.concept}-${s.ticker}`}>
                          <td />
                          <td className="py-0.5 px-2 pl-5 font-medium text-foreground whitespace-nowrap">
                            {s.ticker}
                            <OpenInChartsButton ticker={s.ticker} source="Event Lab · Drivers" className="ml-1.5"
                              testId={`drivers-sub-open-charts-${r.concept}-${r.measure}-${s.ticker}`} />
                          </td>
                          <td className="py-0.5 px-2" colSpan={2} />
                          <td className="py-0.5 px-2">1</td>
                          <td className="py-0.5 px-2">{s.n}{s.thin && <span className="ml-1 text-[9px] text-amber-400">thin</span>}</td>
                          <td className={`py-0.5 px-2 ${signCls(s.slope)}`}>{s.slope == null ? "—" : s.slope > 0 ? "▲" : "▼"}</td>
                          <td className={`py-0.5 px-2 ${signCls(s.slope)}`}>{signed(s.slope, 2)}</td>
                          <td className={`py-0.5 px-2 ${signCls(s.r)}`}>{signed(s.r, 2)}</td>
                          <td className="py-0.5 px-2">{num(s.r2, 2)}</td>
                          <td className={`py-0.5 px-2 ${tCls(s.t)} ${signCls(s.t)}`}>{signed(s.t, 2)}</td>
                          <td className={`py-0.5 px-2 ${signCls(s.rho)}`}>{signed(s.rho, 2)}</td>
                          <td className="py-0.5 px-2">{pct(s.hit, 0)}</td>
                          <td className="py-0.5 px-2 whitespace-nowrap">{s.latest ? `${signed(s.latest.x, 2, ` ${unit}`)}${s.latest.period ? ` · ${s.latest.period}` : ""}` : "—"}</td>
                          <td className={`py-0.5 px-2 ${signCls(s.latest?.z)}`}>{signed(s.latest?.z, 1)}</td>
                          <td className={`py-0.5 px-2 ${signCls(s.latest?.implied)}`}>{yFmt(s.latest?.implied)}</td>
                          <td className="py-0.5 px-1 whitespace-nowrap">
                            <button type="button" className="text-muted-foreground hover:text-foreground mr-1" title="Open in Data Explorer" onClick={(e) => { e.stopPropagation(); openTearSheet(s.ticker!); window.location.hash = "#/data-explorer"; }}><ExternalLink className="w-3 h-3" /></button>
                            {onOpenEarnings && <button type="button" className="text-muted-foreground hover:text-foreground" title="Open in the Earnings tab" onClick={(e) => { e.stopPropagation(); onOpenEarnings(s.ticker!); }}><Megaphone className="w-3 h-3" /></button>}
                          </td>
                        </tr>
                      )) : []),
                    ];
                  })}
                  {rows.length === 0 && <tr><td colSpan={18} className="py-4 text-center text-muted-foreground" data-testid="drivers-empty">No KPI reaches {minN} prints with a reaction for this measure.</td></tr>}
                  {rows.length > 0 && shown.length === 0 && <tr><td colSpan={18} className="py-4 text-center text-muted-foreground">No rows match the column filters.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
          {selected && <Detail row={selected} yLabel={yLabel} m={runM} />}
        </div>
      )}
      {!result && !loading && !err && (
        <div className="text-xs text-muted-foreground" data-testid="drivers-idle">
          {view === "ticker" ? "Pick a company with uploaded fundamentals — its KPIs are ranked by how much of the print reaction they explain." : "Choose a scope and press Run — the covered names are pooled after a within-ticker z of each KPI."}
        </div>
      )}
    </div>
  );
}

// ── detail: scatter + prints ─────────────────────────────────────────────────

function Detail({ row, yLabel, m }: { row: DriverRow; yLabel: string; m?: { metric: string; unit: ChangeUnitLabel } | null }) {
  const unit = driverMeasureUnit(row.concept, row.measure);
  const pooled = row.ticker == null;
  const xKey = pooled ? "z" : "x";
  const tickers = useMemo(() => [...new Set(row.obs.map((o) => o.ticker))], [row.obs]);
  const ct = useChartTheme();
  const colorOf = (t: string) => PALETTE[tickers.indexOf(t) % PALETTE.length];
  const xs = row.obs.map((o) => (pooled ? o.z : o.x));
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const b = row.slope == null ? null : pooled ? row.slope : (() => { const m = xs.reduce((s, v) => s + v, 0) / xs.length; const sd = Math.sqrt(xs.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, xs.length - 1)); return sd > 0 ? row.slope! / sd : null; })();
  const line = b != null && row.intercept != null ? [{ x: x0, y: row.intercept + b * x0 }, { x: x1, y: row.intercept + b * x1 }] : null;
  const latest = row.latest;
  const obsHeads = driversObsHeads(unit, yLabel, pooled, m ?? null);
  const residual = (o: { x: number; z: number; y: number }) => (b == null || row.intercept == null ? null : o.y - (row.intercept + b * (pooled ? o.z : o.x)));
  return (
    <div className="border border-border rounded p-2 space-y-2 min-w-0" data-testid="drivers-detail">
      <div className="text-xs font-semibold">{row.label} · {DRIVER_MEASURE_LABELS[row.measure]}{row.ticker ? ` · ${row.ticker}` : ` · ${row.names} names`}</div>
      <div className="text-[10px] text-muted-foreground">x = {pooled ? `within-ticker z of ${row.label} ${DRIVER_MEASURE_LABELS[row.measure]}` : `${row.label} ${DRIVER_MEASURE_LABELS[row.measure]} (${unit})`} · y = {yLabel} {m ? (m.unit === "%" ? "%" : `(${m.unit || "units"})`) : "%"} · n {row.n} · R² {num(row.r2, 2)} · t {signed(row.t, 2)}</div>
      <div className="h-56" data-testid="drivers-scatter">
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 8, right: 12, bottom: 8, left: -8 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
            <XAxis type="number" dataKey={xKey} name="x" tick={{ fontSize: 10, fill: ct.text }} domain={["auto", "auto"]} />
            <YAxis type="number" dataKey="y" name="y" tick={{ fontSize: 10, fill: ct.text }} domain={["auto", "auto"]} />
            <ZAxis range={[30, 30]} />
            <ReferenceLine y={0} stroke="hsl(var(--muted-foreground))" strokeOpacity={0.4} />
            <ReferenceLine x={0} stroke="hsl(var(--muted-foreground))" strokeOpacity={0.4} />
            {line && <ReferenceLine segment={line} stroke="hsl(var(--primary))" strokeWidth={1.5} ifOverflow="extendDomain" />}
            <Tooltip cursor={{ strokeDasharray: "3 3" }} content={({ payload }) => {
              const p = payload?.[0]?.payload as (typeof row.obs)[number] | undefined;
              if (!p) return null;
              return <div className="rounded border border-border bg-popover px-2 py-1 text-[11px]"><div className="font-semibold">{p.ticker} {p.period || p.reportDate}</div><div>x {signed(p.x, 2, ` ${unit}`)}{pooled ? ` (z ${signed(p.z, 2)})` : ""}</div><div>y {yFmtOf(m ? m.unit : null)(p.y)}</div></div>;
            }} />
            <Scatter data={row.obs} isAnimationActive={false}>
              {row.obs.map((o, i) => <Cell key={i} fill={pooled ? colorOf(o.ticker) : "#60a5fa"} fillOpacity={latest && o.reportDate === latest.reportDate && o.ticker === latest.ticker ? 1 : 0.65} stroke={latest && o.reportDate === latest.reportDate && o.ticker === latest.ticker ? (ct.theme === "dark" ? "#fff" : ct.textStrong) : "none"} />)}
            </Scatter>
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      {pooled && <div className="flex flex-wrap gap-x-2 text-[10px]">{tickers.map((t) => <span key={t}><span className="inline-block w-2 h-2 rounded-full mr-1" style={{ background: colorOf(t) }} />{t}</span>)}</div>}
      <div className="overflow-auto max-h-56 border border-border rounded">
        <table className="w-full text-[11px]" data-testid="drivers-prints">
          <thead><tr className="text-left text-muted-foreground border-b border-border bg-card/60">{([...(pooled ? ["ticker"] : []), "print", "x", ...(pooled ? ["z"] : []), "y", "resid"] as (keyof typeof obsHeads)[]).map((k) => <th key={k} className="py-0.5 px-1 font-medium align-bottom" data-col={k}><Hinted id={`col-drivers-obs-${k}`} hint={obsHeads[k].hint} span><span className="leading-tight">{obsHeads[k].label}</span></Hinted></th>)}</tr></thead>
          <tbody>
            {[...row.obs].reverse().map((o, i) => (
              <tr key={i} className={`border-b border-border/30 ${latest && o.reportDate === latest.reportDate && o.ticker === latest.ticker ? "bg-primary/10" : ""}`}>
                {pooled && (
                  <td className="py-0.5 px-1 font-medium whitespace-nowrap">
                    {o.ticker}
                    <OpenInChartsButton ticker={o.ticker} source="Event Lab · Drivers" className="ml-1.5"
                      testId={`drivers-prints-open-charts-${o.ticker}-${i}`} />
                  </td>
                )}
                <td className="py-0.5 px-1 whitespace-nowrap">{o.period || o.reportDate}<span className="ml-1 text-muted-foreground">{o.reportDate}</span></td>
                <td className={`py-0.5 px-1 ${signCls(o.x)}`}>{signed(o.x, 2)}</td>
                {pooled && <td className={`py-0.5 px-1 ${signCls(o.z)}`}>{signed(o.z, 2)}</td>}
                <td className={`py-0.5 px-1 ${signCls(o.y)}`}>{signed(o.y, 2)}</td>
                <td className={`py-0.5 px-1 ${signCls(residual(o))}`}>{signed(residual(o), 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
