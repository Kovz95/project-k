// Event Lab — Study Family. Faithful port of pages/PriceAction.tsx rewired
// onto the shared event-study libs (lib/eventStudy + lib/eventSources) and
// extended with calendar conditions (earnings / ex-div / macro prints /
// month / yearly-window) plus a per-condition ±bars smear.
// Deliberate deviations from PriceAction: dead chat event bus removed,
// duplicated math replaced by lib imports, calendar condition support added.
import { usePersistedExpanded } from "@/lib/usePersistedExpanded";
import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { API_BASE } from "@/lib/queryClient";
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { createLucideIcon } from "lucide-react";
import {
  LineChart, Line, BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine, CartesianGrid
} from "recharts";
import { getTickers } from "@/lib/dataService";
import { getDates } from "@/lib/dataService";
import { useUniverse } from "@/lib/universeContext";
import { useBaskets } from "@/lib/basketContext";
import { useBasketScope, BasketScopeSelect } from "@/components/BasketScopeSelect";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { isBasketTicker } from "@/lib/basketUtils";
import { getTickerSlim } from "@/lib/dataService";
import { emitChartSignals } from "@/lib/chartBridge";
import { navigateToTicker } from "@/lib/navigateToTicker";
import { BasketTickerPill } from "@/components/BasketTickerPill";
import { UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { AddPairControl } from "@/components/AddPairControl";
import { usePairSet } from "@/lib/usePairSet";
import { legsOf } from "@/lib/pairSet";
import { splitPairKey } from "@/lib/wallPairs";
import { mapPool } from "@/lib/pairLegSeries";
import { useGroupScope } from "@/lib/useGroupScope";
import { GroupRunNote, GroupScopeSlot } from "@/components/GroupScopeSlot";
import { basketOutsiders, basketSymbolOf } from "@/lib/basketMembers";
import { loadBars } from "@/lib/yahooBars";
import { Hinted } from "@/components/Hinted";
import "@/lib/hints/sharedPickers";
import { pairToCharts } from "@/lib/pairToCharts";
import { yieldMain } from "@/lib/yieldMain";
import { getBasketOhlc } from "@/lib/basketOhlc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue
} from "@/components/ui/select";
import {
  Card, CardContent, CardHeader, CardTitle
} from "@/components/ui/card";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { ChevronRight, ChevronDown, Play, Download, Plus, Minus, Activity } from "lucide-react";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import {
  mean, percentile, buildHistogram, extractColumn, computeSigmaInspect,
  HORIZONS_BY_BAR_MODE, BAR_UNIT,
  type EventBundle, type HorizonStats, type EventEntry, type StudyResult,
  type SigmaInspect, type SigmaBasis, type StudyBarMode,
} from "@/lib/eventStudy";
import {
  newStudyCondition, studyConditionLabel, isCalendarType,
  fetchCalendarDates, FUND_KIND_LABELS, FUND_CONDITION_KINDS, fundSeriesKey, fundSeriesMetric,
  METRIC_COND_OPS, METRIC_COND_OP_LABELS, METRIC_COND_DENSE_OPS, metricCondParams, metricConditionGate,
  type StudyCondition, type StudyConditionType, type CalendarDates,
  type FundConditionKind, type MetricCondOp,
} from "@/lib/eventSources";
import { computeStudy, metricOutcomeRefusal, type FundPts, type MetricPts, type StudyOutcome, type StudyRunResult } from "@/lib/eventStudyRun";
import { fetchGuidanceIssuePts } from "@/lib/guidanceMetrics";
import { getMetricSeries } from "@/lib/dataService";
import { FUND_MEASURES, FUND_MEASURE_LABELS, fundMeasureUnit, type FundMeasure } from "@/lib/fundamentalSignals";
import MetricChangeControl from "@/components/MetricChangeControl";
import MetricPicker from "@/components/MetricPicker";
import { metricCoverageSymbols } from "@/lib/useMetricCoverage";
import { metricView, fmtChange, upVerb, PRICE_VIEW, type MetricView } from "@/lib/metricView";
import { normalizeMetricParam, parseChangeParam, type ChangeMode } from "@shared/metricChange";
import { FREQ_LABEL } from "@shared/metricDensity";
import "@/lib/hints/eventStudy";
import { CONCEPTS, CONCEPT_GROUPS } from "@shared/fundamentalConcepts";
import { useColumnFilters, type FilterColumn, type ColumnFilters } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { ColHead } from "@/components/ColHead";
import { fsHead, type FsCtx } from "@/lib/forwardStatsColumns";
import { studyHead, studyFilterLabel, type StudyColCtx } from "@/lib/studyColumns";
import { ValuationAsOfChip } from "@/components/ValuationAsOf";

// Inline icon creation (from bundle)
const UserIcon = createLucideIcon("User", [
  ["path", { d: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2", key: "975kel" }],
  ["circle", { cx: "12", cy: "7", r: "4", key: "17ys0d" }],
]);
const UsersIcon = createLucideIcon("Users", [
  ["path", { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", key: "1yyitq" }],
  ["circle", { cx: "9", cy: "7", r: "4", key: "nufk8" }],
  ["path", { d: "M22 21v-2a4 4 0 0 0-3-3.87", key: "kshegd" }],
  ["path", { d: "M16 3.13a4 4 0 0 1 0 7.75", key: "1da9ce" }],
]);

// ── Constants ──────────────────────────────────────────────────────────────────
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// ── Types ──────────────────────────────────────────────────────────────────────
interface CrossTickerResult {
  ticker: string;
  name: string;
  events: number;
  stats: HorizonStats[];
  baseline: HorizonStats[];
  eventRows: EventEntry[];
  /** Metric outcome run, and this name has no series for the metric ("no {metric}"). */
  noMetric?: boolean;
  /** Metric conditions the density gate refused for this name (reasons). */
  mcBlocked?: string[];
}

/** These read workbook dates or uploads, so they can't fire for a Yahoo-only name. */
const WORKBOOK_ONLY_CONDITIONS = new Set<string>(["fundamental", "earnings", "ex_dividend", "metric"]);

interface RunConfig {
  /** "pairset": one study per pair of the set, shown like a cross run. */
  mode: "single" | "cross" | "pairs" | "pairset";
  symbol: string;
  symbolB?: string;
  tickers: Array<{ ticker: string; name: string; priceOnly?: boolean }>;
  conditions: StudyCondition[];
  combinator: "AND" | "OR";
  barMode: StudyBarMode;
  nonce: number;
  /** Builder-state fingerprint at run time — drives the "settings changed" hint. */
  sig: string;
  /** Outcome metric of THIS run (null / absent = price). Results and headers read it from
   *  the run, never from the live builder, so a metric switch can't relabel old rows. */
  outcome?: StudyOutcome | null;
}

/** The resolved outcome for a view: null on price. */
function outcomeOf(v: MetricView): StudyOutcome | null {
  return v.isPrice ? null : { metric: v.metric, mode: v.mode, scale: v.spec.scale, unit: v.unit };
}

type StudySeries = { dates: string[]; closes: (number | null)[]; opens: (number | null)[]; external: boolean };

/** The A ÷ B bundle a pair study runs on. */
function ratioBundle(A: StudySeries, B: StudySeries, dates: string[]): EventBundle {
  if (!A.external && !B.external) {
    // Both workbook legs share the global axis — keep the original
    // index-aligned ratio path (exact parity with the old page).
    const n = Math.min(A.closes.length, B.closes.length);
    const ratioClose: (number | null)[] = new Array(n), ratioOpen: (number | null)[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const a = A.closes[i], b = B.closes[i];
      ratioClose[i] = (a != null && b != null && b > 0) ? a / b : null;
      const oa = A.opens[i], ob = B.opens[i];
      ratioOpen[i] = (oa != null && ob != null && ob > 0) ? oa / ob : null;
    }
    return { dates, closes: ratioClose, opens: ratioOpen };
  }
  // Mixed/external legs live on different axes — inner-join on dates.
  const idxB = new Map(B.dates.map((d, i) => [d, i]));
  const dts: string[] = [], ratioClose: (number | null)[] = [], ratioOpen: (number | null)[] = [];
  for (let i = 0; i < A.dates.length; i++) {
    const j = idxB.get(A.dates[i]);
    if (j === undefined) continue;
    const a = A.closes[i], b = B.closes[j];
    dts.push(A.dates[i]);
    ratioClose.push(a != null && b != null && b > 0 ? a / b : null);
    const oa = A.opens[i], ob = B.opens[j];
    ratioOpen.push(oa != null && ob != null && ob > 0 ? oa / ob : null);
  }
  return { dates: dts, closes: ratioClose, opens: ratioOpen };
}

function studySignature(mode: string, symbol: string, symbolB: string, conditions: StudyCondition[], combinator: string, barMode: string, outcome?: StudyOutcome | null): string {
  return JSON.stringify(outcome ? [mode, symbol, symbolB, conditions, combinator, barMode, outcome.metric, outcome.mode] : [mode, symbol, symbolB, conditions, combinator, barMode]);
}

/** Prose unit for horizon labels ("5 days" / "3 months"). */
function barWord(mode: StudyBarMode, n: number): string {
  const w = mode === "daily" ? "day" : mode === "weekly" ? "week" : "month";
  return n === 1 ? w : `${w}s`;
}

// ── Study wrapper over the shared libs ─────────────────────────────────────────
// computeStudy lives in lib/eventStudyRun (price path unchanged; metric conditions and a
// metric outcome are optional extras).

/** Inputs a run needs beyond the trigger bundle: trigger-metric points (metric
 *  conditions) and the outcome metric's points. Both read the stored series through
 *  getMetricSeries (client units: decimal-percent metrics ×100), never price. */
interface MetricInputs { metricPts: MetricPts | null; metricLevel: Record<string, number | undefined>; outcomePts: { time: string; value: number }[] | null }

async function fetchMetricInputs(symbol: string, conditions: StudyCondition[], outcome: StudyOutcome | null): Promise<MetricInputs> {
  const metrics = [...new Set(conditions.filter((c) => c?.type === "metric").map((c) => metricCondParams(c).metric))];
  const load = async (m: string) => {
    try {
      const pts = await getMetricSeries(symbol, m, { slim: true });
      return (pts ?? []).filter((p) => Number.isFinite(p.value));
    } catch { return []; }
  };
  const [ptsList, outcomePts] = await Promise.all([
    Promise.all(metrics.map(load)),
    outcome ? load(outcome.metric) : Promise.resolve(null),
  ]);
  const metricPts: MetricPts = {};
  const metricLevel: Record<string, number | undefined> = {};
  metrics.forEach((m, i) => {
    metricPts[m] = ptsList[i];
    // σ moves in the trigger metric's change unit: level × client scale, or % change.
    const v = metricView(m);
    metricLevel[m] = v.mode === "level" ? v.spec.scale : undefined;
  });
  return { metricPts: metrics.length ? metricPts : null, metricLevel, outcomePts: outcome ? (outcomePts as { time: string; value: number }[]) : null };
}

function needsCalendar(conditions: StudyCondition[]): boolean {
  return conditions.some(c => isCalendarType(c.type));
}

/** Fetch the sparse fundamental prints the conditions gate on: the market
 *  workbook's guidance-at-issuance gap (first guidance family with data) and /
 *  or the reported concept series ("Reported · …", resolved per company through
 *  the concept map); null when the study has no fundamental condition. A symbol
 *  without the series simply yields no events for that condition. */
async function fetchFundPts(symbol: string, conditions: StudyCondition[]): Promise<FundPts | null> {
  const fund = conditions.filter(c => c?.type === "fundamental");
  if (!fund.length) return null;
  const out: FundPts = {};
  for (const c of fund) {
    const key = fundSeriesKey(c);
    if (out[key]) continue;
    try {
      const metric = fundSeriesMetric(c);
      const pts = metric ? await getMetricSeries(symbol, metric, { slim: true }) : await fetchGuidanceIssuePts(symbol);
      const clean = (pts ?? []).filter(p => Number.isFinite(p.value));
      if (clean.length > 0) out[key] = clean;
    } catch { /* no such series for this symbol — condition yields no events */ }
  }
  return out;
}

// ── Formatting helpers ─────────────────────────────────────────────────────────
function pctFmt(v: number | null | undefined, decimals = 2): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${v.toFixed(decimals)}%`;
}

function numFmt(v: number | null | undefined, decimals = 2): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toFixed(decimals);
}

/** Column-filter columns for an event list (Date · Trigger · +h forward %).
 *  Values are already in the displayed units (% or the metric outcome's unit). */
function eventFilterColumns(horizons: number[], unit: string, mctx: Pick<StudyColCtx, "metric" | "mUnit" | "upVerb"> = {}): FilterColumn<EventEntry>[] {
  return [
    { key: "date", type: "date", label: studyFilterLabel("date"), get: (ev) => ev.date },
    { key: "trigger", type: "num", label: studyFilterLabel("trigger"), get: (ev) => ev.triggerValue },
    ...horizons.map((h): FilterColumn<EventEntry> => ({ key: `h${h}`, type: "num", label: studyFilterLabel("fwd", { h, unit, ...mctx }), get: (ev) => ev.fwd[h] })),
  ];
}

/** Header context of a run's outcome: nothing on price (headers unchanged). */
function outcomeColCtx(v: MetricView): Pick<StudyColCtx, "metric" | "mUnit" | "upVerb"> {
  return v.isPrice ? {} : { metric: v.metric, mUnit: v.unit, upVerb: upVerb(v) };
}

/** Formatting of a run's forward values: pctFmt on price (unchanged), else the metric unit. */
interface OutFmt {
  isPrice: boolean;
  /** A signed forward value. */
  v: (x: number | null | undefined) => string;
  /** A difference of two averages ("+0.42 pp" / "+12.0 bp"). */
  diff: (x: number) => string;
  /** A spread (std dev): "1.23%" / "12.0bp". */
  spread: (x: number) => string;
  /** Axis tick. */
  tick: (x: number) => string;
  unitWord: string;
  /** Green when the value is favourable: up on price; per the metric's direction otherwise. */
  upGreen: boolean;
}
function outFmtOf(v: MetricView): OutFmt {
  if (v.isPrice) {
    return {
      isPrice: true, v: (x) => pctFmt(x), diff: (x) => `${x > 0 ? "+" : ""}${x.toFixed(2)} pp`,
      spread: (x) => `${numFmt(x)}%`, tick: (x) => `${x.toFixed(1)}%`, unitWord: "%", upGreen: true,
    };
  }
  const u = v.unit;
  const lvl = u !== "%";
  const dU = lvl ? (u || "units") : "pp";
  return {
    isPrice: false,
    v: (x) => fmtChange(x, u),
    diff: (x) => `${x > 0 ? "+" : ""}${x.toFixed(u === "bp" ? 1 : 2)} ${dU}`,
    spread: (x) => (Number.isFinite(x) ? (u === "bp" ? `${x.toFixed(1)}bp` : `${x.toFixed(2)}${u}`) : "—"),
    tick: (x) => (u === "bp" ? `${x.toFixed(0)}bp` : `${x.toFixed(1)}${u}`),
    unitWord: lvl ? (u || "units") : "%",
    upGreen: v.upGreen,
  };
}
/** chart-2 (good) / destructive (bad) for a signed value under the run's direction. */
function toneCls(x: number, upGreen: boolean): string {
  return (x > 0) === upGreen ? "text-chart-2" : "text-destructive";
}

function sigmaZClass(t: number): string {
  return Number.isFinite(t)
    ? t >= 3 ? "bg-destructive/20 text-destructive border-destructive/40"
    : t >= 2 ? "bg-chart-3/20 text-chart-3 border-chart-3/40"
    : t >= 1 ? "bg-chart-1/20 text-chart-1 border-chart-1/40"
    : "bg-muted text-muted-foreground border-border"
    : "bg-muted text-muted-foreground";
}

function resolveBasketName(ticker: string, baskets: any[], fallback = ""): string {
  if (!ticker) return fallback;
  if (!isBasketTicker(ticker)) return ticker;
  const id = ticker.replace("BASKET:", "");
  if (!id) return ticker;
  const b = baskets.find((x: any) => x.id === id);
  return b && b.name ? b.name : "Basket";
}

function useBasketName(): (ticker: string, fallback?: string) => string {
  const { baskets } = useBaskets();
  return (ticker: string, fallback = "") => resolveBasketName(ticker, baskets, fallback);
}

// ── Sub-components ─────────────────────────────────────────────────────────────
/** Density chip for a metric condition on one sample name (single: the ticker; pairs: leg A;
 *  cross: the first name). The run itself gates every name. */
function MetricCondDensity({ cond, symbol }: { cond: StudyCondition; symbol?: string }) {
  const p = metricCondParams(cond);
  const { data: pts } = useQuery({
    queryKey: ["study-mc-density", symbol ?? "", p.metric],
    queryFn: () => getMetricSeries(symbol!, p.metric, { slim: true }).catch(() => []),
    enabled: !!symbol && !isBasketTicker(symbol),
    staleTime: 5 * 60_000,
  });
  if (!symbol || !pts) return null;
  const gate = metricConditionGate(cond, pts);
  const cls = gate.verdict === "block" ? "border-red-500/60 text-red-600 dark:text-red-400"
    : gate.verdict === "warn" ? "border-amber-500/60 text-amber-700 dark:text-amber-400" : "border-border text-muted-foreground";
  return (
    <Hinted id="study-mc-density" hint={{ does: `How often ${p.metric} updates for ${symbol}, and whether this condition can run on it.`, read: gate.reason || "OK for this condition." }}>
      <span data-testid="study-mc-density" data-verdict={gate.verdict}
        className={`inline-flex items-center h-5 px-1.5 rounded border text-[10px] whitespace-nowrap self-end mb-1.5 ${cls}`}>
        {gate.info.points ? FREQ_LABEL[gate.info.freq] : `no ${p.metric}`}{gate.verdict === "block" ? " · blocked" : gate.verdict === "warn" ? " · sparse" : ""}
      </span>
    </Hinted>
  );
}

function ConditionEditor({ cond, onChange, onRemove, canRemove, outcomeIsMetric = false, sampleSymbol, metricSymbols }: {
  cond: StudyCondition; onChange: (c: StudyCondition) => void; onRemove: () => void; canRemove: boolean;
  /** The outcome is a metric: the opening-gap trigger (price opens) is off. */
  outcomeIsMetric?: boolean;
  /** Name the metric-condition density chip samples. */
  sampleSymbol?: string;
  /** Narrow the metric list to what these names have (single-ticker mode only). */
  metricSymbols?: string[];
}) {
  const set = (k: string, v: any) => onChange({ ...cond, [k]: v });
  return (
    <div className="flex flex-wrap items-end gap-2 p-2 bg-muted/40 rounded border border-border">
      <div className="flex flex-col gap-1 min-w-[150px]">
        <Label className="text-xs text-muted-foreground">Type</Label>
        <Select value={cond.type} onValueChange={v => set("type", v as StudyConditionType)}>
          <SelectTrigger className="h-8 min-w-[190px] shrink-0" data-testid="select-condition-type"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="sigma">N-σ daily move</SelectItem>
            <SelectItem value="high52">New 52-week high</SelectItem>
            <SelectItem value="low52">New 52-week low</SelectItem>
            <SelectItem value="gap" disabled={outcomeIsMetric}>Opening gap{outcomeIsMetric ? " (price outcome only)" : ""}</SelectItem>
            <SelectItem value="earnings">Earnings</SelectItem>
            <SelectItem value="ex_dividend">Ex-dividend</SelectItem>
            <SelectItem value="CPI">CPI</SelectItem>
            <SelectItem value="NFP">NFP</SelectItem>
            <SelectItem value="FOMC">FOMC</SelectItem>
            <SelectItem value="GDP">GDP</SelectItem>
            <SelectItem value="month">Start of month</SelectItem>
            <SelectItem value="window">Yearly window</SelectItem>
            <SelectItem value="fundamental">Fundamental print</SelectItem>
            <SelectItem value="metric" data-testid="condition-type-opt-metric">Metric condition</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {cond.type === "metric" && (() => {
        const p = metricCondParams(cond);
        const dense = METRIC_COND_DENSE_OPS.has(p.op);
        const isCross = p.op === "crossAbove" || p.op === "crossBelow";
        return (
          <>
            <div className="flex flex-col gap-1">
              <Label className="text-xs text-muted-foreground">Metric</Label>
              <Hinted id="study-mc-metric" span>
                <MetricPicker value={p.metric} onChange={(m) => m && set("mcMetric", m)} symbols={metricSymbols} testId="study-mc-metric" triggerClassName="h-8 max-w-[220px]" />
              </Hinted>
              <ValuationAsOfChip metrics={[p.metric]} tickers={metricSymbols} compact className="self-start" testId="study-mc-asof-chip" />
            </div>
            <div className="flex flex-col gap-1 w-[170px]">
              <Label className="text-xs text-muted-foreground">Condition</Label>
              <Hinted id="study-mc-op" span>
                <Select value={p.op} onValueChange={(v) => set("mcOp", v as MetricCondOp)}>
                  <SelectTrigger className="h-8" data-testid="study-mc-op"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {METRIC_COND_OPS.map((o) => <SelectItem key={o} value={o} data-testid={`study-mc-op-opt-${o}`}>{METRIC_COND_OP_LABELS[o]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Hinted>
            </div>
            {isCross && (
              <div className="flex flex-col gap-1 w-[110px]">
                <Label className="text-xs text-muted-foreground">Level</Label>
                <Hinted id="study-mc-threshold" span>
                  <Input type="number" step="0.1" value={p.threshold} data-testid="study-mc-threshold"
                    onChange={(e) => { const v = parseFloat(e.target.value); set("mcThreshold", Number.isFinite(v) ? v : 0); }} className="h-8" />
                </Hinted>
              </div>
            )}
            {dense && (
              <>
                <div className="flex flex-col gap-1 w-[80px]">
                  <Label className="text-xs text-muted-foreground">{p.op === "sigmaMove" ? "σ (k)" : "z (k)"}</Label>
                  <Hinted id="study-mc-k" span>
                    <Input type="number" step="0.1" min="0.1" value={p.k} data-testid="study-mc-k"
                      onChange={(e) => { const v = parseFloat(e.target.value); set("mcK", Number.isFinite(v) && v > 0 ? v : 2); }} className="h-8" />
                  </Hinted>
                </div>
                <div className="flex flex-col gap-1 w-[100px]">
                  <Label className="text-xs text-muted-foreground">Window (bars)</Label>
                  <Hinted id="study-mc-window" span>
                    <Input type="number" step="10" min="10" value={p.window} data-testid="study-mc-window"
                      onChange={(e) => set("mcWindow", Math.max(10, parseInt(e.target.value) || 252))} className="h-8" />
                  </Hinted>
                </div>
              </>
            )}
            {p.op === "sigmaMove" && (
              <div className="flex flex-col gap-1 w-[120px]">
                <Label className="text-xs text-muted-foreground">Direction</Label>
                <Hinted id="study-mc-direction" span>
                  <Select value={p.direction} onValueChange={(v) => set("mcDirection", v)}>
                    <SelectTrigger className="h-8" data-testid="study-mc-direction"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="either">Either ±σ</SelectItem>
                      <SelectItem value="up">Up (+σ)</SelectItem>
                      <SelectItem value="down">Down (−σ)</SelectItem>
                    </SelectContent>
                  </Select>
                </Hinted>
              </div>
            )}
            <div className="flex flex-col gap-1 w-[100px]">
              <Label className="text-xs text-muted-foreground">Cooldown (bars)</Label>
              <Hinted id="study-mc-cooldown" span>
                <Input type="number" step="1" min="0" value={p.cooldown} data-testid="study-mc-cooldown"
                  onChange={(e) => set("mcCooldown", Math.max(0, parseInt(e.target.value) || 0))} className="h-8" />
              </Hinted>
            </div>
            <MetricCondDensity cond={cond} symbol={sampleSymbol} />
          </>
        );
      })()}
      {cond.type === "sigma" && (
        <>
          <div className="flex flex-col gap-1 w-[90px]">
            <Label className="text-xs text-muted-foreground">σ threshold</Label>
            <Input type="number" step="0.1" min="0.5" value={cond.sigma}
              onChange={e => set("sigma", parseFloat(e.target.value) || 2)} className="h-8" />
          </div>
          <div className="flex flex-col gap-1 w-[90px]" title="Optional band upper bound: fires when threshold ≤ |σ| < max. Blank = every move at least the threshold.">
            <Label className="text-xs text-muted-foreground">σ max (band)</Label>
            <Input type="number" step="0.1" min="0.6" placeholder="—" value={cond.sigmaMax ?? ""}
              onChange={e => { const v = parseFloat(e.target.value); set("sigmaMax", Number.isFinite(v) && v > 0 ? v : undefined); }} className="h-8" data-testid="input-sigma-max" />
          </div>
          <div className="flex flex-col gap-1 w-[150px]">
            <Label className="text-xs text-muted-foreground">μ/σ basis</Label>
            <Select value={cond.sigmaBasis} onValueChange={v => set("sigmaBasis", v)}>
              <SelectTrigger className="h-8" data-testid="select-sigma-basis"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="rolling">Rolling window</SelectItem>
                <SelectItem value="full">Full history</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {cond.sigmaBasis === "rolling" && (
            <div className="flex flex-col gap-1 w-[110px]">
              <Label className="text-xs text-muted-foreground">Window (d)</Label>
              <Input type="number" step="10" min="20" value={cond.sigmaWindow}
                onChange={e => set("sigmaWindow", parseInt(e.target.value) || 60)} className="h-8" />
            </div>
          )}
          <div className="flex flex-col gap-1 w-[130px]">
            <Label className="text-xs text-muted-foreground">Direction</Label>
            <Select value={cond.sigmaDirection} onValueChange={v => set("sigmaDirection", v)}>
              <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="either">Either ±σ</SelectItem>
                <SelectItem value="up">Up (+σ)</SelectItem>
                <SelectItem value="down">Down (−σ)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </>
      )}
      {cond.type === "gap" && (
        <>
          <div className="flex flex-col gap-1 w-[90px]">
            <Label className="text-xs text-muted-foreground">|Gap| ≥ %</Label>
            <Input type="number" step="0.5" min="0.1" value={cond.gapPct}
              onChange={e => set("gapPct", parseFloat(e.target.value) || 2)} className="h-8" />
          </div>
          <div className="flex flex-col gap-1 w-[130px]">
            <Label className="text-xs text-muted-foreground">Direction</Label>
            <Select value={cond.gapDirection} onValueChange={v => set("gapDirection", v)}>
              <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="either">Either</SelectItem>
                <SelectItem value="up">Gap up</SelectItem>
                <SelectItem value="down">Gap down</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </>
      )}
      {cond.type === "month" && (
        <div className="flex flex-col gap-1 w-[120px]">
          <Label className="text-xs text-muted-foreground">Month</Label>
          <Select value={String(cond.month)} onValueChange={v => set("month", parseInt(v) || 1)}>
            <SelectTrigger className="h-8" data-testid="select-month"><SelectValue /></SelectTrigger>
            <SelectContent>
              {MONTH_NAMES.map((m, i) => <SelectItem key={m} value={String(i + 1)}>{m}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      )}
      {cond.type === "window" && (
        <div className="flex flex-col gap-1 w-[110px]">
          <Label className="text-xs text-muted-foreground">Start (MM-DD)</Label>
          <Input value={cond.startMMDD} placeholder="MM-DD"
            onChange={e => set("startMMDD", e.target.value)} className="h-8"
            data-testid="input-window-start" />
        </div>
      )}
      {cond.type === "fundamental" && (() => {
        const kind = (cond.fundKind ?? "Guidance") as FundConditionKind;
        const concept = cond.fundConcept || "ffo_ps";
        const measure = (cond.fundMeasure || "yoy") as FundMeasure;
        const op = cond.fundOp ?? "gte";
        const unit = kind === "Concept" ? fundMeasureUnit(concept, measure) : "pts";
        const unitHint = unit === "%" ? "% change" : unit === "pts" ? "percentage points" : unit === "bps" ? "bps" : unit === "usd_m" ? "$m" : unit === "usd" ? "$" : unit === "mult" ? "×" : unit;
        return (
          <>
            <div className="flex flex-col gap-1 w-[210px]">
              <Label className="text-xs text-muted-foreground">Series</Label>
              <Select value={kind} onValueChange={v => set("fundKind", v)}>
                <SelectTrigger className="h-8" data-testid="select-fund-kind"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {FUND_CONDITION_KINDS.map(k => <SelectItem key={k} value={k}>{FUND_KIND_LABELS[k]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {kind === "Concept" && (
              <>
                <div className="flex flex-col gap-1 w-[190px]">
                  <Label className="text-xs text-muted-foreground">Concept</Label>
                  <Select value={concept} onValueChange={v => set("fundConcept", v)}>
                    <SelectTrigger className="h-8" data-testid="select-fund-concept"><SelectValue /></SelectTrigger>
                    <SelectContent className="max-h-[320px]">
                      {CONCEPT_GROUPS.map(g => (
                        <div key={g}>
                          <div className="px-2 pt-1.5 pb-0.5 text-[10px] font-semibold text-muted-foreground">{g}</div>
                          {CONCEPTS.filter(c => c.group === g).map(c => <SelectItem key={c.id} value={c.id} data-testid={`fund-concept-opt-${c.id}`}>{c.label}</SelectItem>)}
                        </div>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1 w-[120px]">
                  <Label className="text-xs text-muted-foreground">Measure</Label>
                  <Select value={measure} onValueChange={v => set("fundMeasure", v)}>
                    <SelectTrigger className="h-8" data-testid="select-fund-measure"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {FUND_MEASURES.map(m => <SelectItem key={m} value={m} data-testid={`fund-measure-opt-${m}`}>{FUND_MEASURE_LABELS[m]}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </>
            )}
            <div className="flex flex-col gap-1 w-[110px]">
              <Label className="text-xs text-muted-foreground">Op</Label>
              <Select value={op} onValueChange={v => set("fundOp", v)}>
                <SelectTrigger className="h-8" data-testid="select-fund-op"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="any" data-testid="fund-op-opt-any">any print</SelectItem>
                  <SelectItem value="gte">≥</SelectItem>
                  <SelectItem value="lte">≤</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {op !== "any" && (
              <div className="flex flex-col gap-1 w-[110px]">
                <Label className="text-xs text-muted-foreground">Threshold{unitHint ? ` (${unitHint})` : ""}</Label>
                <Input type="number" step="0.5" value={cond.fundThreshold ?? 0}
                  onChange={e => set("fundThreshold", parseFloat(e.target.value) || 0)} className="h-8"
                  data-testid="input-fund-threshold"
                  title={kind === "Concept"
                    ? "Fires on the report dates where the printed value passes this threshold. The series resolves per company through the concept map (Data Management → Fundamentals → concept mapping)."
                    : "Percentage points of guidance vs consensus. Fires on the days the workbook's guidance is issued or revised."} />
              </div>
            )}
          </>
        );
      })()}
      <div className="flex flex-col gap-1 w-[80px]">
        <Label className="text-xs text-muted-foreground">≤bars prior</Label>
        <Input type="number" step="1" min="0" value={cond.withinBars}
          onChange={e => set("withinBars", Math.max(0, parseInt(e.target.value) || 0))} className="h-8"
          data-testid="input-within-bars"
          title={'Condition also counts if it fired within N prior bars — enables e.g. "2σ move within 5 bars of earnings"'} />
      </div>
      <Button variant="ghost" size="sm" onClick={onRemove} disabled={!canRemove}
        className="h-8 px-2 text-muted-foreground hover:text-destructive" data-testid="button-remove-condition">
        <Minus className="w-3.5 h-3.5" />
      </Button>
    </div>
  );
}

function ResultStats({ run, result, triggerSummary, showAllSingleEvents, setShowAllSingleEvents, pairsTickerA, pairsTickerB, barMode = "daily", cf, view = PRICE_VIEW }: {
  run: any; result: StudyRunResult; triggerSummary: string;
  showAllSingleEvents: boolean; setShowAllSingleEvents: (v: boolean) => void;
  pairsTickerA?: string; pairsTickerB?: string; barMode?: StudyBarMode;
  /** Event-log column filters (owned by the page so CSV export + presets see them). */
  cf: ColumnFilters<EventEntry>;
  /** The RUN's outcome view (price by default). */
  view?: MetricView;
}) {
  // Event log: column filters → most-recent-200 cap → newest first.
  const filteredEvents = cf.apply(result.events);
  const isPairs = !!pairsTickerA && !!pairsTickerB;
  const displayName = useBasketName();
  // Horizons come from the run's own stats, so tables always match the bar
  // mode the study actually ran at.
  const horizons = result.stats.map((s) => s.horizon);
  const unit = BAR_UNIT[barMode];
  const f = outFmtOf(view);
  const mctx = outcomeColCtx(view);
  const fsCtx: FsCtx = { counted: "events with a full forward window at this horizon", from: "the event bar", ...(view.isPrice ? {} : { metric: view.metric, unit: view.unit, upVerb: upVerb(view) }) };
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant="secondary" data-testid="badge-symbol">{displayName(run.symbol)}</Badge>
        <Badge variant="outline">{triggerSummary}</Badge>
        {!view.isPrice && <Badge variant="outline" data-testid="study-outcome-badge">Outcome: {view.label}</Badge>}
        <Badge variant="outline" data-testid="badge-event-count">{result.events.length} events</Badge>
        {result.events.length === 0 && (
          <span className="text-xs text-muted-foreground">
            No events match the trigger. Try loosening thresholds, switching AND→OR, or picking a different ticker.
          </span>
        )}
        {result.mcBlocked?.length ? (
          <span className="text-xs text-amber-400" data-testid="study-mc-blocked">Metric condition off for this name: {result.mcBlocked.join("; ")}</span>
        ) : null}
      </div>
      {result.events.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-semibold text-muted-foreground">
              {view.isPrice ? "Forward return statistics (event vs. unconditional baseline)" : `Forward change in ${view.label} (event vs. unconditional baseline)`}
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="overflow-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="text-left text-muted-foreground border-b border-border">
                    <th className="py-1.5 pr-3 font-medium align-bottom"><ColHead {...fsHead("horizon", fsCtx)} /></th>
                    <th className="py-1.5 pr-3 font-medium align-bottom"><ColHead {...fsHead("events", fsCtx)} /></th>
                    <th className="py-1.5 pr-3 font-medium align-bottom"><ColHead {...fsHead("mean", fsCtx)} /></th>
                    <th className="py-1.5 pr-3 font-medium align-bottom"><ColHead {...fsHead("median", fsCtx)} /></th>
                    <th className="py-1.5 pr-3 font-medium align-bottom"><ColHead {...fsHead("std", fsCtx)} /></th>
                    <th className="py-1.5 pr-3 font-medium align-bottom"><ColHead {...fsHead("pUp", fsCtx)} /></th>
                    <th className="py-1.5 pr-3 font-medium align-bottom"><ColHead {...fsHead("winLoss", fsCtx)} /></th>
                    <th className="py-1.5 pr-3 font-medium align-bottom"><ColHead {...fsHead("p25p75", fsCtx)} /></th>
                    <th className="py-1.5 pr-3 font-medium align-bottom"><ColHead {...fsHead("minMax", fsCtx)} /></th>
                    <th className="py-1.5 pr-3 font-medium align-bottom text-muted-foreground"><ColHead {...fsHead("anyDayMean", fsCtx)} /></th>
                    <th className="py-1.5 pr-3 font-medium align-bottom text-muted-foreground"><ColHead {...fsHead("anyDayPUp", fsCtx)} /></th>
                    <th className="py-1.5 pr-3 font-medium align-bottom"><ColHead {...fsHead("vsAnyDay", fsCtx)} /></th>
                  </tr>
                </thead>
                <tbody>
                  {result.stats.map(stat => {
                    const base = result.baseline.find(b => b.horizon === stat.horizon)!;
                    const edge = Number.isFinite(stat.mean) && Number.isFinite(base.mean) ? stat.mean - base.mean : NaN;
                    const edgeClass = Number.isFinite(edge) ? toneCls(edge, f.upGreen) : "";
                    const pUpClass = Number.isFinite(stat.pUp) ? (stat.pUp >= 0.5) === f.upGreen ? "text-chart-2" : "text-destructive" : "";
                    return (
                      <tr key={stat.horizon} className="border-b border-border/50 hover:bg-muted/30">
                        <td className="py-1.5 pr-3 font-medium">{`${stat.horizon} ${barWord(barMode, stat.horizon)}`}</td>
                        <td className="py-1.5 pr-3">{stat.count}</td>
                        <td className={`py-1.5 pr-3 font-semibold ${edgeClass}`}>{f.v(stat.mean)}</td>
                        <td className="py-1.5 pr-3">{f.v(stat.median)}</td>
                        <td className="py-1.5 pr-3 text-muted-foreground">{f.spread(stat.std)}</td>
                        <td className={`py-1.5 pr-3 font-semibold ${pUpClass}`}>{Number.isFinite(stat.pUp) ? `${(stat.pUp * 100).toFixed(1)}%` : "—"}</td>
                        <td className="py-1.5 pr-3">{numFmt(stat.winLoss)}</td>
                        <td className="py-1.5 pr-3 text-muted-foreground">{f.v(stat.p25)} / {f.v(stat.p75)}</td>
                        <td className="py-1.5 pr-3 text-muted-foreground">{f.v(stat.min)} / {f.v(stat.max)}</td>
                        <td className="py-1.5 pr-3 text-muted-foreground">{f.v(base.mean)}</td>
                        <td className="py-1.5 pr-3 text-muted-foreground">{Number.isFinite(base.pUp) ? `${(base.pUp * 100).toFixed(1)}%` : "—"}</td>
                        <td className={`py-1.5 pr-3 font-semibold ${edgeClass}`}>{Number.isFinite(edge) ? f.diff(edge) : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="mt-2 text-[10px] text-muted-foreground leading-relaxed">
              {view.isPrice ? (
                <>Returns are close-to-close from the event bar. <b>vs any day</b> subtracts the unconditional (every-bar) average at each horizon. <b>Avg win ÷ avg loss</b> = |mean(winners)| / |mean(losers)|. <b>% up</b> counts positive returns whatever the trigger's direction. Hover a header for its definition.</>
              ) : (
                <>Changes in {view.metric} from the event bar ({view.mode === "pct" ? "% change" : `level change in ${view.unit || "its own units"}`}); the trigger still decides the dates. <b>vs any day</b> subtracts the unconditional (every-bar) average at each horizon. <b>% {upVerb(view)}</b> counts rises in {view.metric} whatever the trigger's direction{view.words.kind === "valuation" ? ` (a rise reads ${view.words.up.toLowerCase()})` : ""}. Hover a header for its definition.</>
              )}
            </div>
          </CardContent>
        </Card>
      )}
      {result.events.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-semibold text-muted-foreground">
              {view.isPrice ? "Average cumulative return path after event (day 0 = event)" : `Average change in ${view.metric} after event (day 0 = event, ${f.unitWord})`}
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={result.avgPath} margin={{ top: 8, right: 16, bottom: 8, left: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="day" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                  label={{ value: `Trading ${barWord(barMode, 2)} after event`, position: "insideBottom", offset: -4, style: { fontSize: 10, fill: "hsl(var(--muted-foreground))" } }} />
                <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                  tickFormatter={(v) => f.tick(v)} />
                <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", fontSize: 11 }}
                  formatter={(v: any, k: any) => k === "cumret" ? (f.isPrice ? [`${Number(v).toFixed(3)}%`, "Avg cum ret"] : [f.v(Number(v)), "Avg change"]) : [v, k]}
                  labelFormatter={(v) => `Day ${v}`} />
                <ReferenceLine y={0} stroke="hsl(var(--muted-foreground))" strokeDasharray="3 3" />
                <Line type="monotone" dataKey="cumret" stroke="hsl(var(--chart-1))" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}
      {result.events.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {horizons.map(h => {
            const bins = buildHistogram(result.distribution[h], 24);
            return (
              <Card key={h}>
                <CardHeader className="pb-1">
                  <CardTitle className="text-xs font-semibold text-muted-foreground">{h}-{barWord(barMode, 1)} forward {f.isPrice ? "return" : `change (${f.unitWord})`} distribution</CardTitle>
                </CardHeader>
                <CardContent className="pt-0 h-40">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={bins} margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
                      <XAxis dataKey="bucket" tick={{ fontSize: 9, fill: "hsl(var(--muted-foreground))" }}
                        interval={Math.max(1, Math.floor(bins.length / 6))} />
                      <YAxis tick={{ fontSize: 9, fill: "hsl(var(--muted-foreground))" }} width={24} />
                      <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", fontSize: 11 }}
                        formatter={(v: any) => [v, "Count"]}
                        labelFormatter={(label: any, payload: any) => {
                          const item = payload?.[0]?.payload;
                          return item ? (f.isPrice ? `${item.lo.toFixed(2)}% to ${item.hi.toFixed(2)}%` : `${f.v(item.lo)} to ${f.v(item.hi)}`) : label;
                        }} />
                      <ReferenceLine x={bins.find(b => b.lo <= 0 && b.hi >= 0)?.bucket ?? "0"}
                        stroke="hsl(var(--muted-foreground))" />
                      <Bar dataKey="count" fill="hsl(var(--chart-2))" />
                    </BarChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
      {result.events.length > 0 && (
        <Card>
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-xs font-semibold text-muted-foreground">
              Event log ({result.events.length} signals)
            </CardTitle>
            <div className="flex items-center gap-3">
              <Button variant="outline" size="sm" className="h-7 text-[11px] gap-1"
                onClick={() => {
                  const signals = result.events.map(ev => ({
                    date: ev.date, value: ev.triggerValue,
                    direction: ev.triggerValue >= 0 ? "up" : "down",
                    label: triggerSummary,
                  }));
                  if (isPairs) {
                    pairToCharts(pairsTickerA!, pairsTickerB!, `Pair ${pairsTickerA}/${pairsTickerB} · ${result.events.length} signals · ${triggerSummary}`, signals);
                    return;
                  }
                  (emitChartSignals as any)?.({
                    ticker: run.symbol,
                    label: isPairs ? `Pair ${pairsTickerA}/${pairsTickerB} · ${result.events.length} signals · ${triggerSummary}` : `Price Action · ${result.events.length} signals · ${triggerSummary}`,
                    signals,
                  });
                }}
                data-testid="button-show-on-chart"
                title="Jump to Charts and pin these signals on the price chart">
                <ChevronRight className="h-3 w-3" /> Show on chart
              </Button>
              {filteredEvents.length > 200 && (
                <div className="flex items-center gap-1.5">
                  <Label htmlFor="show-all-single" className="text-[10px] text-muted-foreground">Show all</Label>
                  <Switch id="show-all-single" checked={showAllSingleEvents}
                    onCheckedChange={setShowAllSingleEvents} data-testid="switch-show-all-single" />
                </div>
              )}
            </div>
          </CardHeader>
          <CardContent className="pt-0">
            <ColumnFilterBar cf={cf} shown={filteredEvents.length} total={result.events.length} className="mb-1.5" />
            <div className="max-h-96 overflow-auto">
              <table className="w-full text-xs border-collapse" data-testid={isPairs ? "study-pairs-event-log" : "study-event-log"}>
                <thead className="sticky top-0 bg-card z-20 [&_th]:bg-card">
                  <tr className="text-left text-muted-foreground border-b border-border">
                    <th className="py-1.5 pr-3 font-medium align-bottom"><ColHead {...studyHead("date")} filter={<ColumnFilterButton cf={cf} columnKey="date" rows={result.events} />} /></th>
                    <th className="py-1.5 pr-3 font-medium align-bottom"><ColHead {...studyHead("trigger")} filter={<ColumnFilterButton cf={cf} columnKey="trigger" rows={result.events} />} /></th>
                    {horizons.map(h => <th key={h} className="py-1.5 pr-3 font-medium align-bottom"><ColHead {...studyHead("fwd", { h, unit, ...mctx })} col={`h${h}`} filter={<ColumnFilterButton cf={cf} columnKey={`h${h}`} rows={result.events} />} /></th>)}
                  </tr>
                </thead>
                <tbody>
                  {filteredEvents.length === 0 && (
                    <tr><td colSpan={2 + horizons.length} className="py-4 text-center text-muted-foreground">No rows match the column filters.</td></tr>
                  )}
                  {(showAllSingleEvents ? filteredEvents : filteredEvents.slice(-200)).slice().reverse().map((ev, i) => {
                    const firstCond = run.conditions[0];
                    // Calendar trigger values are the event day's % move.
                    const isSigmaOrGap = firstCond && (firstCond.type === "sigma" || firstCond.type === "gap" || isCalendarType(firstCond.type));
                    return (
                      <tr key={`${ev.date}-${i}`} className="border-b border-border/50 hover:bg-muted/30">
                        <td className="py-1 pr-3">{ev.date}</td>
                        <td className="py-1 pr-3">{isSigmaOrGap ? pctFmt(ev.triggerValue) : numFmt(ev.triggerValue)}</td>
                        {horizons.map(h => {
                          const v = ev.fwd[h];
                          const cls = v == null || v === 0 ? "" : toneCls(v, f.upGreen);
                          return <td key={h} className={`py-1 pr-3 ${cls}`}>{f.v(v ?? null)}</td>;
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {filteredEvents.length > 200 && !showAllSingleEvents && (
                <div className="text-[10px] text-muted-foreground mt-1">
                  Showing most recent 200 of {filteredEvents.length} signals. Toggle "Show all" above or use CSV export for the full list.
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────
/** Preset hand-off from sibling families (e.g. Sigma row → "how has this name
 *  behaved after moves like today's?"). A new nonce applies + auto-runs. */
export interface StudyPreset {
  ticker: string;
  /** Present for a pair: the study runs on ticker ÷ tickerB. */
  tickerB?: string;
  sigma: number;
  /** Band upper bound (|z| < sigmaMax); undefined = floor semantics. */
  sigmaMax?: number;
  direction: "up" | "down" | "either";
  /** In bars of `barMode` (Sigma's lookback on its own bars). */
  sigmaWindow: number;
  /** The bars Sigma ran on (absent = daily): the study runs on the same bars, so a weekly
   *  −2σ band is matched against weekly moves. */
  barMode?: "daily" | "weekly" | "monthly";
  nonce: number;
}

export default function StudyFamily({ preset }: { preset?: StudyPreset | null }) {
  const { data: allTickers = [] } = useQuery({ queryKey: ["/api/tickers"], queryFn: () => getTickers() });
  const { data: dates = [] } = useQuery({ queryKey: ["/api/dates"], queryFn: () => getDates() });
  const { universeTickers, isFiltered, filteredCount, totalCount } = useUniverse();
  const { baskets } = useBaskets();

  const basketScope = useBasketScope("reit-viz:basket-scope:price-action");
  const filteredTickers = useMemo(() => {
    const base = universeTickers ? allTickers.filter((t: any) => universeTickers.has(t.ticker)) : allTickers;
    return base.filter((t: any) => basketScope.inScope(t.ticker));
  }, [allTickers, universeTickers, basketScope.members, basketScope.inScope]);

  // Global group for the cross-section. The picker lists stay on the workbook.
  const group = useGroupScope(filteredTickers as any[], "study");
  const { hydrate: hydrateGroup } = group;
  const liveCrossTickers = useMemo<RunConfig["tickers"]>(() => {
    if (group.source !== "global") {
      const wb = filteredTickers.map((t: any) => ({ ticker: t.ticker, name: t.name }));
      return [...wb, ...basketOutsiders(basketScope.members, allTickers as any[]).map((t) => ({ ticker: t, name: t, priceOnly: true }))];
    }
    const out: RunConfig["tickers"] = [];
    for (const m of group.members) {
      const sym = basketSymbolOf(m);
      if (sym) out.push({ ticker: sym, name: m.name ?? "", priceOnly: !m.inWorkbook });
    }
    return out;
  }, [group.source, group.members, filteredTickers, basketScope.members, allTickers]);
  // A template's exact saved list replaces the live cross-section (lib/universePin).
  // Pool = every workbook name + basket outsiders + the global group's whole pool.
  const universePin = useUniversePin();
  const crossPool = useMemo<RunConfig["tickers"]>(() => {
    const out: RunConfig["tickers"] = (allTickers as any[]).map((t) => ({ ticker: t.ticker, name: t.name }));
    for (const t of basketOutsiders(basketScope.members, allTickers as any[])) out.push({ ticker: t, name: t, priceOnly: true });
    if (group.source === "global") {
      for (const m of group.pool) {
        const sym = basketSymbolOf(m);
        if (sym) out.push({ ticker: sym, name: m.name ?? "", priceOnly: !m.inWorkbook });
      }
    }
    return out;
  }, [allTickers, basketScope.members, group.source, group.pool]);
  const crossTickers = useMemo<RunConfig["tickers"]>(
    () => (universePin.exact ? universePin.pick(crossPool, (t) => t.ticker) : liveCrossTickers),
    [universePin.exact, universePin.pick, crossPool, liveCrossTickers],
  );
  const liveCrossSyms = useMemo(() => liveCrossTickers.map((t) => t.ticker), [liveCrossTickers]);
  const crossPoolSyms = useMemo(() => crossPool.map((t) => t.ticker), [crossPool]);
  const [groupLoad, setGroupLoad] = useState<{ total: number; loaded: number; missing: string[]; skippedWhy: string | null; stopped?: boolean } | null>(null);
  // Groups belong to the cross-section, so a hand-off must land there.
  useEffect(() => { if (group.source === "global") setMode("cross"); }, [group.source]);

  const getBasketName = useCallback((ticker: string) => {
    if (!isBasketTicker(ticker)) return ticker;
    const id = ticker.replace("BASKET:", "");
    const b = baskets.find((b: any) => b.id === id);
    return b?.name ? b.name : "Basket";
  }, [baskets]);

  const [mode, setMode] = useState<"single" | "cross" | "pairs">("single");
  const [ticker, setTicker] = useState("");
  const [tickerB, setTickerB] = useState("");
  const [conditions, setConditions] = useState<StudyCondition[]>([newStudyCondition("sigma")]);
  const [combinator, setCombinator] = useState<"AND" | "OR">("AND");
  const [barMode, setBarMode] = useState<StudyBarMode>("daily");
  const [rankHorizon, setRankHorizon] = useState(20);
  const [sortKey, setSortKey] = useState("edge");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [runConfig, setRunConfig] = useState<RunConfig | null>(null);
  const [crossProgress, setCrossProgress] = useState<{ done: number; total: number } | null>(null);
  const [crossResults, setCrossResults] = useState<CrossTickerResult[] | null>(null);
  // Pair-set runs: every pair of the set through the cross results.
  const pairSet = usePairSet("event-lab:study");
  const { hydrate: hydratePairSet } = pairSet;
  const [crossSkipped, setCrossSkipped] = useState<string[]>([]);
  const [isCrossRunning, setIsCrossRunning] = useState(false);
  const [expandedTicker, setExpandedTicker] = usePersistedExpanded<string | null>("study-cross", null);
  const [showAllSingleEvents, setShowAllSingleEvents] = useState(false);
  // Outcome (docs/metric-expansion-plan.md §3.9 a): price by default. Event dates still come
  // from the trigger; the forward stats measure this metric's change.
  const [outcomeMetric, setOutcomeMetric] = useState("close");
  const [outcomeChange, setOutcomeChange] = useState<ChangeMode | undefined>(undefined);
  const outcomeView = useMemo(() => metricView(outcomeMetric, outcomeChange), [outcomeMetric, outcomeChange]);
  // Pairs (and pair sets) stay on price: the A ÷ B ratio of a metric is out of scope.
  const builderOutcome = useMemo(() => (mode === "pairs" ? null : outcomeOf(outcomeView)), [mode, outcomeView]);
  // Every cross / pair-set run takes a token; a run that is no longer the latest drops its results.
  const crossRunRef = useRef(0);

  // Symbols the user typed in manually (any Yahoo/FMP symbol) — exempt from
  // the not-in-universe reset below, like BASKET: tickers.
  const customSymbolsRef = useRef<Set<string>>(new Set());
  const workbookSet = useMemo(() => new Set(allTickers.map((t: any) => t.ticker)), [allTickers]);
  // Unified picker hand-off: workbook symbols select directly; anything else
  // registers as an external Yahoo/FMP symbol (exempt from the universe reset).
  const pickSymbol = useCallback((raw: string, target: "a" | "b") => {
    const sym = raw.trim().toUpperCase();
    if (!sym || !/^[A-Z0-9.\-^=]{1,12}$/.test(sym)) return;
    if (!workbookSet.has(sym) && !isBasketTicker(sym)) customSymbolsRef.current.add(sym);
    if (target === "a") setTicker(sym);
    else setTickerB(sym);
  }, [workbookSet]);

  useEffect(() => {
    if (!ticker && filteredTickers.length) setTicker(filteredTickers[0].ticker);
    // BASKET: synthetic tickers and manually-entered external symbols are valid
    // subjects but never appear in filteredTickers — don't reset them.
    if (ticker && !isBasketTicker(ticker) && !customSymbolsRef.current.has(ticker) && filteredTickers.length && !filteredTickers.find((t: any) => t.ticker === ticker))
      setTicker(filteredTickers[0].ticker);
  }, [filteredTickers, ticker]);

  useEffect(() => {
    if (!tickerB && filteredTickers.length >= 2) setTickerB(filteredTickers[1].ticker);
    if (tickerB && !isBasketTicker(tickerB) && !customSymbolsRef.current.has(tickerB) && filteredTickers.length && !filteredTickers.find((t: any) => t.ticker === tickerB))
      setTickerB(filteredTickers.find((t: any) => t.ticker !== ticker)?.ticker ?? "");
  }, [filteredTickers, tickerB, ticker]);

  // Load any symbol's daily series: workbook data on the global axis when the
  // symbol is in the workbook (or a BASKET:), else the server's Yahoo/FMP
  // price proxy (self-contained axis; adj closes + opens, so every condition
  // type works — earnings/ex-div dates only exist for workbook tickers).
  const loadAnySeries = useCallback(async (symbol: string): Promise<{ dates: string[]; closes: (number | null)[]; opens: (number | null)[]; external: boolean } | null> => {
    // BASKET: synthetic legs — equal/scheme-weighted composite closes from the
    // basket OHLC endpoint (close-only, own axis: gap conditions yield 0 hits).
    if (isBasketTicker(symbol)) {
      const id = symbol.slice("BASKET:".length);
      const basket = (baskets as any[]).find((b) => b.id === id);
      if (!basket) return null;
      const ohlc = await getBasketOhlc(basket).catch(() => null);
      if (!ohlc?.closes?.length) return null;
      return { dates: ohlc.priceDates, closes: ohlc.closes, opens: [], external: true };
    }
    try {
      const raw = await getTickerSlim(symbol, ["close", "open"]);
      const closes = extractColumn(raw, "close", dates.length);
      if (closes.length) return { dates, closes, opens: extractColumn(raw, "open", dates.length), external: false };
    } catch { /* fall through to the proxy */ }
    try {
      const resp = await fetch(`${API_BASE}/api/yahoo-prices/${encodeURIComponent(symbol)}`);
      if (!resp.ok) return null;
      const j = await resp.json();
      const closes: number[] = (j.adjCloses?.length ? j.adjCloses : j.closes) ?? [];
      if (!j.dates?.length || !closes.length) return null;
      return { dates: j.dates, closes, opens: j.opens ?? [], external: true };
    } catch { return null; }
  }, [dates, baskets]);

  // Single ticker query (series + calendar dates when a calendar condition exists)
  const { data: singleData, isFetching: loadingSingle } = useQuery({
    queryKey: ["ticker-raw-sf", runConfig?.symbol, runConfig?.nonce],
    queryFn: async () => {
      if (!runConfig || runConfig.mode !== "single") return null;
      const nonce = runConfig.nonce;
      const outcome = runConfig.outcome ?? null;
      const needMetric = !!outcome || runConfig.conditions.some((c) => c.type === "metric");
      const [series, calendar, fundPts, metricIn] = await Promise.all([
        loadAnySeries(runConfig.symbol),
        needsCalendar(runConfig.conditions) ? fetchCalendarDates(runConfig.symbol) : Promise.resolve(null),
        fetchFundPts(runConfig.symbol, runConfig.conditions),
        needMetric ? fetchMetricInputs(runConfig.symbol, runConfig.conditions, outcome) : Promise.resolve(null),
      ]);
      return { nonce, series, calendar, fundPts, metricIn };
    },
    enabled: !!runConfig && runConfig.mode === "single" && dates.length > 0,
  });

  const singleResult = useMemo(() => {
    if (!runConfig || runConfig.mode !== "single" || !singleData?.series) return null;
    // A payload fetched for an older run never renders under this run's headers.
    if (singleData.nonce !== runConfig.nonce) return null;
    const s = singleData.series;
    const bundle: EventBundle = { dates: s.dates, closes: s.closes, opens: s.opens };
    const mi = singleData.metricIn;
    return computeStudy(bundle, runConfig.conditions, runConfig.combinator, singleData.calendar, runConfig.barMode, singleData.fundPts,
      mi || runConfig.outcome ? { metricPts: mi?.metricPts, metricLevel: mi?.metricLevel, outcome: runConfig.outcome ?? null, outcomePts: mi?.outcomePts ?? null } : undefined);
  }, [runConfig, singleData]);

  // Pairs query (calendar dates come from symbol A when a calendar condition exists)
  const { data: pairsData, isFetching: loadingPairs } = useQuery({
    queryKey: ["ticker-raw-sf-pairs", runConfig?.symbol, runConfig?.symbolB, runConfig?.nonce],
    queryFn: async () => {
      if (!runConfig || runConfig.mode !== "pairs" || !runConfig.symbolB) return null;
      const nonce = runConfig.nonce;
      const needMetric = runConfig.conditions.some((c) => c.type === "metric");
      const [a, b, calendar, fundPts, metricIn] = await Promise.all([
        loadAnySeries(runConfig.symbol),
        loadAnySeries(runConfig.symbolB),
        needsCalendar(runConfig.conditions) ? fetchCalendarDates(runConfig.symbol) : Promise.resolve(null),
        // Like the calendar, guidance prints come from leg A.
        fetchFundPts(runConfig.symbol, runConfig.conditions),
        // Metric conditions read leg A too; pair outcomes stay on the price ratio.
        needMetric ? fetchMetricInputs(runConfig.symbol, runConfig.conditions, null) : Promise.resolve(null),
      ]);
      return { nonce, a, b, calendar, fundPts, metricIn };
    },
    enabled: !!runConfig && runConfig.mode === "pairs" && !!runConfig.symbolB && dates.length > 0,
  });

  const pairsResult = useMemo(() => {
    if (!runConfig || runConfig.mode !== "pairs" || !pairsData?.a || !pairsData?.b) return null;
    if (pairsData.nonce !== runConfig.nonce) return null;
    const bundle = ratioBundle(pairsData.a, pairsData.b, dates);
    const mi = pairsData.metricIn;
    return computeStudy(bundle, runConfig.conditions, runConfig.combinator, pairsData.calendar, runConfig.barMode, pairsData.fundPts,
      mi ? { metricPts: mi.metricPts, metricLevel: mi.metricLevel } : undefined);
  }, [runConfig, pairsData, dates]);

  const crossStopRef = useRef(false);
  const [crossStopped, setCrossStopped] = useState(false);
  const cancelCross = useCallback(() => { crossStopRef.current = true; setCrossStopped(true); }, []);
  const runCrossStudy = useCallback(async (cfg: { tickers: RunConfig["tickers"]; conditions: StudyCondition[]; combinator: "AND" | "OR"; barMode: StudyBarMode; outcome?: StudyOutcome | null }) => {
    const run = ++crossRunRef.current;
    const stale = () => run !== crossRunRef.current;
    crossStopRef.current = false;
    setCrossStopped(false);
    setIsCrossRunning(true);
    setCrossResults(null);
    setCrossProgress({ done: 0, total: cfg.tickers.length });
    const needsCal = needsCalendar(cfg.conditions);
    const outcome = cfg.outcome ?? null;
    const needMetric = !!outcome || cfg.conditions.some((c) => c.type === "metric");
    const results: CrossTickerResult[] = [];
    const batchSize = 8;
    const workbookNames = cfg.tickers.filter((t) => !t.priceOnly);
    const priceOnly = cfg.tickers.filter((t) => t.priceOnly);
    const halted = () => crossStopRef.current || stale();
    let i = 0;
    async function worker() {
      while (i < workbookNames.length && !halted()) {
        const idx = i++;
        const t = workbookNames[idx];
        try {
          // Per-ticker calendar fetch is cheap: macro dates are shared/cached by dataService.
          const [raw, calendar, fundPts, metricIn] = await Promise.all([
            getTickerSlim(t.ticker, ["close", "open"]),
            needsCal ? fetchCalendarDates(t.ticker) : Promise.resolve(null),
            fetchFundPts(t.ticker, cfg.conditions),
            needMetric ? fetchMetricInputs(t.ticker, cfg.conditions, outcome) : Promise.resolve(null),
          ]);
          const close = extractColumn(raw, "close", dates.length);
          const open = extractColumn(raw, "open", dates.length);
          // No manual progress bump here — the finally below increments once
          // per ticker (the old page double-counted no-data tickers).
          if (!close.length) continue;
          const bundle: EventBundle = { dates, closes: close, opens: open };
          const res = computeStudy(bundle, cfg.conditions, cfg.combinator, calendar, cfg.barMode, fundPts,
            metricIn ? { metricPts: metricIn.metricPts, metricLevel: metricIn.metricLevel, outcome, outcomePts: metricIn.outcomePts } : undefined);
          // A metric outcome never falls back to price: a name without the series says so.
          results.push({
            ticker: t.ticker, name: t.name, events: res.events.length, stats: res.stats, baseline: res.baseline, eventRows: res.events,
            ...(res.noOutcome ? { noMetric: true } : {}), ...(res.mcBlocked?.length ? { mcBlocked: res.mcBlocked } : {}),
          });
        } catch {} finally {
          if (!stale()) setCrossProgress(p => p ? { ...p, done: p.done + 1 } : null);
        }
      }
    }
    await Promise.all(Array.from({ length: batchSize }, () => worker()));
    if (stale()) return;
    // Names outside the workbook: bulk Yahoo bars, studied on their own calendar.
    // Conditions built on workbook data can't fire for them, and that's said out loud.
    setGroupLoad(null);
    if (priceOnly.length && !crossStopRef.current) {
      const blocked = cfg.conditions.find((c) => WORKBOOK_ONLY_CONDITIONS.has(c.type));
      if (outcome) {
        // Yahoo bars carry price only: never study their price under a metric outcome.
        setGroupLoad({ total: priceOnly.length, loaded: 0, missing: [], skippedWhy: `no ${outcome.metric} outside the workbook (price only)` });
      } else if (blocked) {
        setGroupLoad({ total: priceOnly.length, loaded: 0, missing: [], skippedWhy: `"${blocked.type}" conditions need workbook data` });
      } else {
        const names = new Map(priceOnly.map((t) => [t.ticker.toUpperCase(), t.name]));
        let loaded = 0;
        const { missing } = await loadBars([...names.keys()], {
          fields: ["opens", "closes", "adjCloses"],
          isCancelled: () => halted(),
          onChunk: async (rows) => {
            let k = 0;
            for (const [sym, r] of Object.entries(rows)) {
              try {
                const adj = r.adjCloses ?? r.closes ?? [];
                const raw = r.closes ?? adj;
                // Adjust opens too, so a gap isn't a dividend.
                const opens = (r.opens ?? []).map((o, j) => (raw[j] > 0 ? (o * adj[j]) / raw[j] : o));
                const calendar = needsCal ? await fetchCalendarDates(sym).catch(() => null) : null;
                const res = computeStudy({ dates: r.dates, closes: adj, opens }, cfg.conditions, cfg.combinator, calendar, cfg.barMode, null);
                results.push({ ticker: sym, name: names.get(sym) ?? "", events: res.events.length, stats: res.stats, baseline: res.baseline, eventRows: res.events });
                loaded++;
              } catch { /* reported as not loaded */ }
              if (++k % 10 === 0) await yieldMain();
            }
            if (!stale()) setCrossProgress({ done: workbookNames.length + loaded, total: cfg.tickers.length });
          },
        });
        if (stale()) return;
        setGroupLoad({ total: priceOnly.length, loaded, missing, skippedWhy: null, stopped: crossStopRef.current });
      }
    }
    if (stale()) return;
    setCrossResults(results);
    setIsCrossRunning(false);
  }, [dates]);

  // Same loop and results as a cross run, with each leg loaded once. Calendar and
  // guidance conditions read leg A, the single-pair convention.
  const runPairSetStudy = useCallback(async (cfg: { pairs: string[]; legs: string[]; conditions: StudyCondition[]; combinator: "AND" | "OR"; barMode: StudyBarMode }) => {
    const run = ++crossRunRef.current;
    const stale = () => run !== crossRunRef.current;
    crossStopRef.current = false;
    setCrossStopped(false);
    setIsCrossRunning(true);
    setCrossResults(null);
    setCrossSkipped([]);
    setCrossProgress({ done: 0, total: cfg.pairs.length });
    const legSet = new Set(cfg.legs);
    const needsCal = needsCalendar(cfg.conditions);
    const series = new Map<string, StudySeries | null>();
    await mapPool(legsOf(cfg.pairs, legSet), 8, async (sym) => {
      if (!crossStopRef.current) series.set(sym, await loadAnySeries(sym).catch(() => null));
    });
    const needMetric = cfg.conditions.some((c) => c.type === "metric");
    const legAInputs = new Map<string, Promise<[Awaited<ReturnType<typeof fetchCalendarDates>> | null, FundPts | null, MetricInputs | null]>>();
    const inputsFor = (sym: string) => {
      let p = legAInputs.get(sym);
      if (!p) {
        p = Promise.all([
          needsCal ? fetchCalendarDates(sym) : Promise.resolve(null),
          fetchFundPts(sym, cfg.conditions),
          // Metric conditions read leg A (the single-pair convention); outcomes stay on the ratio's price.
          needMetric ? fetchMetricInputs(sym, cfg.conditions, null) : Promise.resolve(null),
        ]);
        legAInputs.set(sym, p);
      }
      return p;
    };
    const results: CrossTickerResult[] = [];
    const skipped: string[] = [];
    for (let i = 0; i < cfg.pairs.length && !crossStopRef.current && !stale(); i++) {
      const pair = cfg.pairs[i];
      try {
        const ab = splitPairKey(pair, legSet);
        const A = ab ? series.get(ab[0]) : null;
        const B = ab ? series.get(ab[1]) : null;
        if (!ab || !A || !B) { skipped.push(pair); continue; }
        const [calendar, fundPts, mi] = await inputsFor(ab[0]);
        const res = computeStudy(ratioBundle(A, B, dates), cfg.conditions, cfg.combinator, calendar, cfg.barMode, fundPts,
          mi ? { metricPts: mi.metricPts, metricLevel: mi.metricLevel } : undefined);
        results.push({ ticker: pair, name: "Pair ratio", events: res.events.length, stats: res.stats, baseline: res.baseline, eventRows: res.events,
          ...(res.mcBlocked?.length ? { mcBlocked: res.mcBlocked } : {}) });
      } catch {
        skipped.push(pair);
      } finally {
        if (!stale()) setCrossProgress((p) => (p ? { ...p, done: p.done + 1 } : null));
        if (i % 8 === 7) await yieldMain(); // keep the tab responsive across hundreds of pairs
      }
    }
    if (stale()) return;
    setCrossResults(results);
    setCrossSkipped(skipped);
    setIsCrossRunning(false);
  }, [dates, loadAnySeries]);

  // Apply an incoming preset: reflect it in the builder UI AND run directly
  // with a locally-built config (state updates are async — building the config
  // here avoids racing the setters).
  const appliedPresetNonce = useRef<number | null>(null);
  // When a preset hand-off was just applied (e.g. on mount from a Sigma row),
  // the workspace restore that follows must not clobber its builder fields.
  const presetAppliedAtRef = useRef(0);
  useEffect(() => {
    if (!preset || preset.nonce === appliedPresetNonce.current) return;
    appliedPresetNonce.current = preset.nonce;
    presetAppliedAtRef.current = Date.now();
    const cond: StudyCondition = {
      ...newStudyCondition("sigma"),
      sigma: preset.sigma,
      sigmaMax: preset.sigmaMax,
      sigmaDirection: preset.direction,
      sigmaWindow: preset.sigmaWindow,
      sigmaBasis: "rolling",
    };
    const presetMode = preset.tickerB ? "pairs" : "single";
    setMode(presetMode);
    setTicker(preset.ticker);
    if (preset.tickerB) {
      // Legs may be Yahoo symbols outside the current scope; keep them in the pickers.
      customSymbolsRef.current.add(preset.ticker);
      customSymbolsRef.current.add(preset.tickerB);
      setTickerB(preset.tickerB);
    }
    setConditions([cond]);
    // Sigma hand-offs are price studies on Sigma's own bars (sigmaWindow counts those bars).
    const presetBars = preset.barMode === "weekly" || preset.barMode === "monthly" ? preset.barMode : "daily";
    setBarMode(presetBars);
    setOutcomeMetric("close");
    setOutcomeChange(undefined);
    setRunConfig({
      mode: presetMode, symbol: preset.ticker, symbolB: preset.tickerB,
      tickers: filteredTickers.map((t: any) => ({ ticker: t.ticker, name: t.name })),
      conditions: [{ ...cond }],
      combinator: "AND", barMode: presetBars, nonce: preset.nonce,
      sig: studySignature(presetMode, preset.ticker, preset.tickerB ?? "", [cond], "AND", presetBars),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset]);

  // Builder-state fingerprint; a non-empty pair set replaces the A/B pickers.
  const builderSig = useCallback(() => {
    const setRun = mode === "pairs" && pairSet.pairs.length > 0;
    return setRun
      ? studySignature("pairset", pairSet.pairs.join(","), "", conditions, combinator, barMode)
      : studySignature(mode, ticker, mode === "pairs" ? tickerB : "", conditions, combinator, barMode, builderOutcome);
  }, [mode, ticker, tickerB, conditions, combinator, barMode, pairSet.pairs, builderOutcome]);

  // A gap trigger needs price opens: refused while the outcome is a metric.
  const outcomeRefusal = useMemo(() => metricOutcomeRefusal(conditions, builderOutcome), [conditions, builderOutcome]);

  const handleRun = useCallback(() => {
    const setRun = mode === "pairs" && pairSet.pairs.length > 0;
    if (mode === "single" && !ticker) return;
    if (mode === "pairs" && !setRun && (!ticker || !tickerB || ticker === tickerB)) return;
    if (outcomeRefusal) return;
    const cfg: RunConfig = {
      mode: setRun ? "pairset" : mode, symbol: ticker,
      symbolB: mode === "pairs" && !setRun ? tickerB : undefined,
      tickers: crossTickers,
      conditions: conditions.map(c => ({ ...c })),
      combinator, barMode, nonce: Date.now(),
      sig: builderSig(),
      ...(builderOutcome && !setRun ? { outcome: { ...builderOutcome } } : {}),
    };
    setRunConfig(cfg);
    setExpandedTicker(null);
    if (mode === "cross") {
      setCrossSkipped([]);
      runCrossStudy({ tickers: cfg.tickers, conditions: cfg.conditions, combinator: cfg.combinator, barMode: cfg.barMode, outcome: cfg.outcome ?? null });
    } else if (setRun) {
      runPairSetStudy({ pairs: pairSet.pairs, legs: pairSet.legs, conditions: cfg.conditions, combinator: cfg.combinator, barMode: cfg.barMode });
    } else {
      crossRunRef.current++; // drop any cross run still in flight
      setCrossResults(null);
    }
  }, [mode, ticker, tickerB, crossTickers, conditions, combinator, barMode, runCrossStudy, runPairSetStudy, pairSet.pairs, pairSet.legs, builderSig, builderOutcome, outcomeRefusal]);

  // Lesson from M3: a metric / change-mode switch clears the results, so rows measured on the
  // old outcome never sit under the new outcome's headers (and in-flight runs are dropped).
  const changeOutcome = useCallback((metric: string, change: ChangeMode | undefined) => {
    setOutcomeMetric(metric);
    setOutcomeChange(change);
    crossRunRef.current++;
    crossStopRef.current = true;
    setIsCrossRunning(false);
    setCrossProgress(null);
    setCrossResults(null);
    setRunConfig(null);
  }, []);

  const triggerSummary = useMemo(() => runConfig
    ? runConfig.conditions.map(studyConditionLabel).join(runConfig.combinator === "AND" ? " AND " : " OR ")
    : "", [runConfig]);

  // Results follow the bar mode of the RUN; the builder toggle only takes
  // effect on the next Run. rankHorizon snaps into the active horizon set.
  const activeBarMode: StudyBarMode = runConfig?.barMode ?? barMode;
  const horizons = HORIZONS_BY_BAR_MODE[activeBarMode];
  const barUnit = BAR_UNIT[activeBarMode];
  const effRankHorizon = horizons.includes(rankHorizon) ? rankHorizon : horizons[Math.min(2, horizons.length - 1)];
  // The RUN's outcome (headers, units, colours): price until a metric run exists.
  const runView = useMemo(() => (runConfig?.outcome ? metricView(runConfig.outcome.metric, runConfig.outcome.mode) : PRICE_VIEW), [runConfig?.outcome]);
  const runMctx = useMemo(() => outcomeColCtx(runView), [runView]);
  const runFmt = useMemo(() => outFmtOf(runView), [runView]);

  // ── Column filters ──
  const eventCols = useMemo(() => eventFilterColumns(horizons, barUnit, runMctx), [horizons, barUnit, runMctx]);
  const cfSingleEvents = useColumnFilters(eventCols, { persistKey: "study-events" });
  const cfPairsEvents = useColumnFilters(eventCols, { persistKey: "study-pairs-events" });
  // Shared by whichever cross-mode ticker row is expanded (only one at a time).
  const cfCrossEvents = useColumnFilters(eventCols, { persistKey: "study-cross-events" });
  // Per-ticker ranked results — stats at the rank horizon, as displayed.
  // Header / filter-label context for the cross tables (lib/studyColumns).
  const crossColCtx = useMemo<StudyColCtx>(() => ({
    h: effRankHorizon, unit: barUnit, crossUnit: runConfig?.mode === "pairset" ? "pair" : "ticker", ...runMctx,
  }), [effRankHorizon, barUnit, runConfig?.mode, runMctx]);
  const crossCols = useMemo<FilterColumn<CrossTickerResult>[]>(() => {
    const st = (r: CrossTickerResult) => r.stats.find(x => x.horizon === effRankHorizon);
    const bs = (r: CrossTickerResult) => r.baseline.find(x => x.horizon === effRankHorizon);
    const L = (key: string) => studyFilterLabel(key, crossColCtx);
    return [
      { key: "ticker", type: "text", label: L("ticker"), get: (r) => r.ticker },
      { key: "name", type: "text", label: L("name"), get: (r) => r.name },
      { key: "events", type: "num", label: L("events"), get: (r) => r.events },
      { key: "mean", type: "num", label: L("mean"), get: (r) => st(r)?.mean },
      { key: "median", type: "num", label: L("median"), get: (r) => st(r)?.median },
      { key: "pUp", type: "num", label: L("pUp"), get: (r) => { const p = st(r)?.pUp; return p == null || !Number.isFinite(p) ? null : p * 100; } },
      { key: "baseMean", type: "num", label: L("baseMean"), get: (r) => bs(r)?.mean },
      { key: "edge", type: "num", label: L("edge"), get: (r) => { const s = st(r), b = bs(r); return s && b && Number.isFinite(s.mean) && Number.isFinite(b.mean) ? s.mean - b.mean : null; } },
    ];
  }, [effRankHorizon, crossColCtx]);
  const cfCross = useColumnFilters(crossCols, { persistKey: "study-cross" });

  // ── Workspace save/restore: builder + table settings. Run output (runConfig,
  // cross results) is not captured. A preset hand-off applied moments before
  // (or still pending) wins over the snapshot's builder fields. ──
  const serializeStudy = useCallback(() => ({
    mode, ticker, tickerB, conditions, combinator, barMode, rankHorizon, sortKey, sortDir, showAllSingleEvents,
    pairSet: pairSet.state,
    customSymbols: [ticker, tickerB].filter((t) => t && customSymbolsRef.current.has(t)),
    basketId: basketScope.basketId,
    groupScope: group.serialize(),
    colFiltersSingleEvents: cfSingleEvents.filters,
    colFiltersPairsEvents: cfPairsEvents.filters,
    colFiltersCrossEvents: cfCrossEvents.filters,
    colFiltersCross: cfCross.filters,
    universePin: universePin.serialize(),
    // Outcome metric: saved only off price (absent = price, so old snapshots load unchanged).
    ...(outcomeMetric !== "close" ? { metric: outcomeMetric, ...(outcomeChange ? { changeMode: outcomeChange } : {}) } : {}),
  }), [mode, ticker, tickerB, conditions, combinator, barMode, rankHorizon, sortKey, sortDir, showAllSingleEvents, pairSet.state,
    basketScope.basketId, cfSingleEvents.filters, cfPairsEvents.filters, cfCrossEvents.filters, cfCross.filters, group.serialize, universePin.serialize,
    outcomeMetric, outcomeChange]);
  const { setBasketId: setStudyBasketId } = basketScope;
  const restoreStudy = useCallback((s: any) => {
    if (!s) return;
    hydrateGroup(s.groupScope);
    const presetPending = !!preset && preset.nonce !== appliedPresetNonce.current;
    const presetJustApplied = Date.now() - presetAppliedAtRef.current < 2000;
    if (!presetPending && !presetJustApplied) {
      if (Array.isArray(s.customSymbols)) for (const sym of s.customSymbols) if (typeof sym === "string" && sym) customSymbolsRef.current.add(sym);
      if (s.mode === "single" || s.mode === "cross" || s.mode === "pairs") setMode(s.mode);
      if (typeof s.ticker === "string") setTicker(s.ticker);
      if (typeof s.tickerB === "string") setTickerB(s.tickerB);
      if (s.pairSet !== undefined) hydratePairSet(s.pairSet);
      if (Array.isArray(s.conditions) && s.conditions.length) {
        setConditions(s.conditions
          .filter((c: any) => c && typeof c === "object")
          .map((c: any) => ({ ...newStudyCondition(c.type ?? "sigma"), ...c })));
      }
      if (s.barMode === "daily" || s.barMode === "weekly" || s.barMode === "monthly") setBarMode(s.barMode);
      // Snapshots without a metric are price studies.
      setOutcomeMetric(normalizeMetricParam(s.metric));
      setOutcomeChange(parseChangeParam(s.changeMode));
    }
    if (s.combinator === "AND" || s.combinator === "OR") setCombinator(s.combinator);
    if (typeof s.rankHorizon === "number" && Number.isFinite(s.rankHorizon)) setRankHorizon(s.rankHorizon);
    if (typeof s.sortKey === "string") setSortKey(s.sortKey);
    if (s.sortDir === "asc" || s.sortDir === "desc") setSortDir(s.sortDir);
    if (typeof s.showAllSingleEvents === "boolean") setShowAllSingleEvents(s.showAllSingleEvents);
    if (typeof s.basketId === "string") setStudyBasketId(s.basketId);
    if (s.colFiltersSingleEvents !== undefined) cfSingleEvents.setAll(s.colFiltersSingleEvents);
    if (s.colFiltersPairsEvents !== undefined) cfPairsEvents.setAll(s.colFiltersPairsEvents);
    if (s.colFiltersCrossEvents !== undefined) cfCrossEvents.setAll(s.colFiltersCrossEvents);
    if (s.colFiltersCross !== undefined) cfCross.setAll(s.colFiltersCross);
    if ("universePin" in s) universePin.hydrate(s.universePin);
  }, [preset, setStudyBasketId, hydratePairSet, cfSingleEvents.setAll, cfPairsEvents.setAll, cfCrossEvents.setAll, cfCross.setAll, universePin.hydrate]);
  useWorkspaceTab("event-lab:study", serializeStudy, restoreStudy);
  const filteredCrossResults = useMemo(() => (crossResults ? cfCross.apply(crossResults) : null), [crossResults, cfCross.apply]);

  // Pipeline: crossResults → column filters → sort.
  const sortedCrossResults = useMemo(() => {
    if (!filteredCrossResults) return null;
    const sorted = filteredCrossResults.slice();
    sorted.sort((a, b) => {
      const sk = a.stats.find(x => x.horizon === effRankHorizon)!;
      const mk = b.stats.find(x => x.horizon === effRankHorizon)!;
      const bk = a.baseline.find(x => x.horizon === effRankHorizon)!;
      const bm = b.baseline.find(x => x.horizon === effRankHorizon)!;
      const dir = sortDir === "asc" ? 1 : -1;
      if (sortKey === "ticker") return dir * a.ticker.localeCompare(b.ticker);
      if (sortKey === "name") return dir * a.name.localeCompare(b.name);
      if (sortKey === "events") return (a.events - b.events) * dir;
      if (sortKey === "mean") return ((Number.isFinite(sk.mean) ? sk.mean : -Infinity) - (Number.isFinite(mk.mean) ? mk.mean : -Infinity)) * dir;
      if (sortKey === "median") return ((Number.isFinite(sk.median) ? sk.median : -Infinity) - (Number.isFinite(mk.median) ? mk.median : -Infinity)) * dir;
      if (sortKey === "pUp") return ((Number.isFinite(sk.pUp) ? sk.pUp : -Infinity) - (Number.isFinite(mk.pUp) ? mk.pUp : -Infinity)) * dir;
      if (sortKey === "baseMean") return ((Number.isFinite(bk.mean) ? bk.mean : -Infinity) - (Number.isFinite(bm.mean) ? bm.mean : -Infinity)) * dir;
      if (sortKey === "edge") {
        const ea = Number.isFinite(sk.mean) && Number.isFinite(bk.mean) ? sk.mean - bk.mean : -Infinity;
        const eb = Number.isFinite(mk.mean) && Number.isFinite(bm.mean) ? mk.mean - bm.mean : -Infinity;
        return (ea - eb) * dir;
      }
      return 0;
    });
    return sorted;
  }, [filteredCrossResults, sortKey, sortDir, effRankHorizon]);

  const exportSingleCsv = useCallback(() => {
    if (!singleResult || !runConfig) return;
    const lines = ["Date,TriggerValue," + horizons.map(h => `Fwd_${h}${barUnit}_%`).join(","),
      ...cfSingleEvents.apply(singleResult.events).map(ev => [ev.date, ev.triggerValue.toFixed(4), ...horizons.map(h => ev.fwd[h] != null ? ev.fwd[h]!.toFixed(4) : "")].join(","))];
    downloadCsv(`${ticker}_event_study${csvTag(runConfig)}.csv`, lines.join("\n"));
  }, [singleResult, runConfig, ticker, cfSingleEvents.apply]);

  const exportPairsCsv = useCallback(() => {
    if (!pairsResult || !runConfig) return;
    const lines = ["Date,RatioTriggerValue," + horizons.map(h => `Fwd_${h}${barUnit}_%`).join(","),
      ...cfPairsEvents.apply(pairsResult.events).map(ev => [ev.date, ev.triggerValue.toFixed(4), ...horizons.map(h => ev.fwd[h] != null ? ev.fwd[h]!.toFixed(4) : "")].join(","))];
    downloadCsv(`${ticker}_over_${tickerB}_event_study.csv`, lines.join("\n"));
  }, [pairsResult, runConfig, ticker, tickerB, cfPairsEvents.apply]);

  const exportCrossCsv = useCallback(() => {
    if (!sortedCrossResults || !runConfig) return;
    const lines = [["Ticker", "Name", "Events", ...horizons.flatMap(h => [`Mean_${h}${barUnit}`, `Pup_${h}${barUnit}`, `Edge_${h}${barUnit}_pp`])].join(",")];
    for (const row of sortedCrossResults) {
      const cols = [row.ticker, `"${row.name.replace(/"/g, '""')}"`, String(row.events), ...horizons.flatMap(h => {
        const s = row.stats.find(x => x.horizon === h)!;
        const b = row.baseline.find(x => x.horizon === h)!;
        const edge = Number.isFinite(s.mean) && Number.isFinite(b.mean) ? s.mean - b.mean : NaN;
        return [Number.isFinite(s.mean) ? s.mean.toFixed(4) : "", Number.isFinite(s.pUp) ? s.pUp.toFixed(4) : "", Number.isFinite(edge) ? edge.toFixed(4) : ""];
      })];
      lines.push(cols.join(","));
    }
    downloadCsv(`cross_sectional_event_study${csvTag(runConfig)}.csv`, lines.join("\n"));
  }, [sortedCrossResults, runConfig]);

  const exportCrossEventsCsv = useCallback(() => {
    if (!sortedCrossResults || !runConfig) return;
    const lines = [["Ticker", "Name", "Date", "TriggerValue", ...horizons.map(h => `Fwd_${h}${barUnit}_%`)].join(",")];
    for (const row of sortedCrossResults)
      for (const ev of cfCrossEvents.apply(row.eventRows))
        lines.push([row.ticker, `"${row.name.replace(/"/g, '""')}"`, ev.date, Number.isFinite(ev.triggerValue) ? ev.triggerValue.toFixed(4) : "", ...horizons.map(h => ev.fwd[h] != null ? ev.fwd[h]!.toFixed(4) : "")].join(","));
    downloadCsv(`cross_sectional_all_events${csvTag(runConfig)}.csv`, lines.join("\n"));
  }, [sortedCrossResults, runConfig, cfCrossEvents.apply]);

  // Aggregate stays on the FULL result set (it is the universe-wide summary);
  // column filters only narrow the per-ticker table + exports.
  const crossAggregate = useMemo(() => {
    if (!crossResults) return null;
    const withEvents = crossResults.filter(t => t.events > 0);
    if (!withEvents.length) return null;
    return horizons.map(h => {
      const means = withEvents.map(t => t.stats.find(x => x.horizon === h)?.mean).filter((v): v is number => Number.isFinite(v as number));
      const pUps = withEvents.map(t => t.stats.find(x => x.horizon === h)?.pUp).filter((v): v is number => Number.isFinite(v as number));
      const edges = withEvents.map(t => {
        const s = t.stats.find(x => x.horizon === h);
        const b = t.baseline.find(x => x.horizon === h);
        return s && b && Number.isFinite(s.mean) && Number.isFinite(b.mean) ? s.mean - b.mean : NaN;
      }).filter(v => Number.isFinite(v));
      const posEdge = edges.filter(e => e > 0).length;
      return {
        horizon: h, nTickers: withEvents.length,
        avgMean: means.length ? mean(means) : NaN,
        medMean: means.length ? percentile(means.slice().sort((a, b) => a - b), 0.5) : NaN,
        avgPup: pUps.length ? mean(pUps) : NaN,
        avgEdge: edges.length ? mean(edges) : NaN,
        posEdgeFraction: edges.length ? posEdge / edges.length : NaN,
      };
    });
  }, [crossResults]);

  const totalCrossEvents = useMemo(() => crossResults?.reduce((s, t) => s + t.events, 0) ?? 0, [crossResults]);

  const handleColSort = (col: string) => {
    if (col === sortKey) setSortDir(d => d === "asc" ? "desc" : "asc");
    else { setSortKey(col); setSortDir(col === "ticker" || col === "name" ? "asc" : "desc"); }
  };

  // Distinguish "still fetching/computing" from "fetched but no usable close
  // data" — the old page's `|| !result` spun forever on dataless payloads.
  const isLoadingSingle = !!runConfig && runConfig.mode === "single" && (loadingSingle || (!singleResult && (singleData == null || singleData.nonce !== runConfig.nonce)));
  const noDataSingle = !!runConfig && runConfig.mode === "single" && !loadingSingle && singleData != null && singleData.nonce === runConfig.nonce && !singleResult;
  // Metric outcome, but this name has no series for it: say so, never fall back to price.
  const noOutcomeSingle = !!runConfig?.outcome && runConfig.mode === "single" && !!singleResult?.noOutcome;
  const isLoadingPairs = !!runConfig && runConfig.mode === "pairs" && (loadingPairs || (!pairsResult && pairsData == null));
  const noDataPairs = !!runConfig && runConfig.mode === "pairs" && !loadingPairs && pairsData != null && !pairsResult;
  const pairSetActive = mode === "pairs" && pairSet.pairs.length > 0;
  const isCrossRun = runConfig?.mode === "cross" || runConfig?.mode === "pairset";
  const isPairSetRun = runConfig?.mode === "pairset";
  const crossUnit = isPairSetRun ? "pair" : "ticker";
  const canRun = !(mode === "single" && !ticker) && !(mode === "pairs" && !pairSetActive && (!ticker || !tickerB || ticker === tickerB))
    && !(mode === "cross" && crossTickers.length === 0) && !outcomeRefusal;
  // Results on screen no longer match the builder — nudge to re-run.
  const isStale = runConfig != null
    && runConfig.sig !== builderSig();

  return (
    <div className="flex flex-col gap-3 p-3 h-full overflow-auto">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <Play className="w-4 h-4 text-primary" /> Price Action — Event Study
            <PagePresets
              storageKey="reit-viz:study:presets"
              label="Templates"
              testIdPrefix="study-presets"
              className="ml-auto font-normal"
              capture={() => ({
                mode, ticker, tickerB, conditions, combinator, barMode, rankHorizon, sortKey, sortDir,
                colFiltersCross: cfCross.filters,
                colFiltersCrossEvents: cfCrossEvents.filters,
                colFiltersEvents: cfSingleEvents.filters,
                colFiltersPairsEvents: cfPairsEvents.filters,
                basketId: basketScope.basketId,
                groupScope: group.serialize(),
                ...(outcomeMetric !== "close" ? { metric: outcomeMetric, ...(outcomeChange ? { changeMode: outcomeChange } : {}) } : {}),
              })}
              apply={(c) => {
                if (c?.mode === "single" || c?.mode === "cross" || c?.mode === "pairs") setMode(c.mode);
                if (typeof c?.ticker === "string") setTicker(c.ticker);
                if (typeof c?.tickerB === "string") setTickerB(c.tickerB);
                if (Array.isArray(c?.conditions) && c.conditions.length) setConditions(c.conditions);
                // Templates without a metric are price templates.
                setOutcomeMetric(normalizeMetricParam(c?.metric));
                setOutcomeChange(parseChangeParam(c?.changeMode));
                if (c?.combinator === "AND" || c?.combinator === "OR") setCombinator(c.combinator);
                if (c?.barMode === "daily" || c?.barMode === "weekly" || c?.barMode === "monthly") setBarMode(c.barMode);
                if (Number.isFinite(c?.rankHorizon)) setRankHorizon(c.rankHorizon);
                if (typeof c?.sortKey === "string" && c.sortKey) setSortKey(c.sortKey);
                if (c?.sortDir === "asc" || c?.sortDir === "desc") setSortDir(c.sortDir);
                if (c?.colFiltersCross !== undefined) cfCross.setAll(c.colFiltersCross);
                if (c?.colFiltersCrossEvents !== undefined) cfCrossEvents.setAll(c.colFiltersCrossEvents);
                if (c?.colFiltersEvents !== undefined) cfSingleEvents.setAll(c.colFiltersEvents);
                if (c?.colFiltersPairsEvents !== undefined) cfPairsEvents.setAll(c.colFiltersPairsEvents);
                // Older templates have no scope: leave the current basket/group alone.
                if (typeof c?.basketId === "string") setStudyBasketId(c.basketId);
                if (c?.groupScope) hydrateGroup(c.groupScope);
              }}
              universe={() => (mode === "cross" ? crossTickers.map((t) => t.ticker) : [])}
              pin={universePin}
            />
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-0 flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            {/* Mode selector */}
            <div className="flex flex-col gap-1">
              <Label className="text-xs text-muted-foreground">Mode</Label>
              <div className="inline-flex rounded border border-border overflow-hidden h-8">
                <button onClick={() => setMode("single")} data-testid="button-mode-single"
                  className={`px-3 text-xs flex items-center gap-1.5 ${mode === "single" ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}>
                  <UserIcon className="w-3.5 h-3.5" /> Single
                </button>
                <button onClick={() => setMode("cross")} data-testid="button-mode-cross"
                  className={`px-3 text-xs flex items-center gap-1.5 border-l border-border ${mode === "cross" ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}>
                  <UsersIcon className="w-3.5 h-3.5" /> Cross-section
                </button>
                <button onClick={() => setMode("pairs")} data-testid="button-mode-pairs"
                  className={`px-3 text-xs flex items-center gap-1.5 border-l border-border ${mode === "pairs" ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}>
                  <ChevronRight className="w-3.5 h-3.5" /> Pairs
                </button>
              </div>
            </div>

            {mode === "single" && (
              <>
                <div
                  className={isBasketTicker(ticker) ? "opacity-40 pointer-events-none" : ""}
                  data-testid="study-picker-single"
                  title="Search the workbook by ticker/name, or type any Yahoo/FMP symbol and press Enter. Earnings/ex-div conditions exist only for workbook tickers."
                >
                  <UnifiedTickerPicker
                    tickers={filteredTickers}
                    value={isBasketTicker(ticker) ? "" : ticker}
                    onChange={(t) => pickSymbol(t, "a")}
                    label="Ticker — search or any Yahoo symbol"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label className="text-xs text-muted-foreground">Basket</Label>
                  <BasketTickerPill activeTicker={ticker} onSelectTicker={setTicker} fallbackTicker={filteredTickers[0]?.ticker ?? null} />
                </div>
              </>
            )}

            {mode === "pairs" && (
              <>
                <div className="flex flex-col gap-1 min-w-[240px]" data-testid="study-picker-a">
                  <UnifiedTickerPicker
                    tickers={filteredTickers}
                    value={ticker}
                    onChange={(t) => pickSymbol(t, "a")}
                    label="Ticker A (long) — search or any symbol"
                  />
                  <BasketTickerPill activeTicker={ticker} onSelectTicker={setTicker} fallbackTicker={filteredTickers[0]?.ticker ?? null} />
                </div>
                <div className="flex flex-col gap-1 min-w-[240px]" data-testid="study-picker-b">
                  <UnifiedTickerPicker
                    tickers={filteredTickers}
                    value={tickerB}
                    onChange={(t) => pickSymbol(t, "b")}
                    label="Ticker B (short) — search or any symbol"
                  />
                  <BasketTickerPill activeTicker={tickerB} onSelectTicker={setTickerB} fallbackTicker={filteredTickers[1]?.ticker ?? null} />
                </div>
                {ticker && tickerB && ticker === tickerB && !pairSetActive && (
                  <span className="text-[10px] text-red-400 pb-2">Legs must differ.</span>
                )}
                <div className="flex flex-col gap-1">
                  <Label className="text-xs text-muted-foreground">Pair set</Label>
                  <AddPairControl
                    tickers={filteredTickers as any[]}
                    set={pairSet}
                    basketScope={basketScope}
                    scopeTickers={filteredTickers.map((t: any) => t.ticker as string)}
                    testIdPrefix="study-pair"
                    buttonClassName="h-8 px-2 text-xs"
                  />
                </div>
                {pairSetActive && (
                  <span className="text-[10px] text-muted-foreground pb-2 max-w-[180px]" data-testid="study-pair-set-note">Running the pair set; Ticker A and B are ignored until it is cleared.</span>
                )}
              </>
            )}

            {/* Outcome (docs/metric-expansion-plan.md §3.9 a): what the forward stats measure. Price is the default. */}
            <div className="flex flex-col gap-1" data-testid="study-outcome-wrap">
              <Hinted id="study-outcome" span><Label className="text-xs text-muted-foreground">Outcome</Label></Hinted>
              <MetricChangeControl
                metric={outcomeMetric}
                changeMode={outcomeChange}
                onChange={(v) => {
                  const m = normalizeMetricParam(v.metric);
                  if (m === outcomeMetric && v.changeMode === outcomeChange) return;
                  changeOutcome(m, v.changeMode);
                }}
                testIdPrefix="study-outcome"
                disabled={mode === "pairs"}
                pickerProps={{ symbols: mode === "single" ? metricCoverageSymbols(ticker) : undefined }}
              />
            </div>
            {mode === "pairs" && outcomeMetric !== "close" && (
              <span className="text-[10px] text-muted-foreground pb-2 max-w-[200px]" data-testid="study-outcome-pairs-note">
                Pair studies measure the price ratio; the outcome metric applies to Single and Cross-section.
              </span>
            )}

            {/* Bar frequency: conditions + horizons run on these bars */}
            <div className="flex flex-col gap-1">
              <Label className="text-xs text-muted-foreground" title="Bar frequency the study runs on: weekly/monthly resample the series to period-end bars before condition evaluation, and horizons count those bars (e.g. +3mo).">Bars</Label>
              <div className="inline-flex rounded border border-border overflow-hidden h-8">
                {(["daily", "weekly", "monthly"] as StudyBarMode[]).map((m) => (
                  <button key={m} onClick={() => setBarMode(m)} data-testid={`study-bars-${m}`}
                    className={`px-2.5 text-xs font-mono font-bold ${m !== "daily" ? "border-l border-border" : ""} ${barMode === m ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}>
                    {m === "daily" ? "D" : m === "weekly" ? "W" : "M"}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <Label className="text-xs text-muted-foreground">Universe</Label>
              <div className="h-8 px-2 flex items-center gap-1.5 rounded border border-border bg-card text-xs">
                {isFiltered ? (
                  <>
                    <Badge variant="secondary" className="text-[10px]">filtered</Badge>
                    <span>{filteredCount} / {totalCount}</span>
                  </>
                ) : (
                  <span className="text-muted-foreground">All {totalCount} tickers</span>
                )}
              </div>
            </div>

            <div className="flex gap-2 ml-auto items-center">
              {/* Basket scope — restricts the cross-section universe + picker lists */}
              <label className="flex items-center gap-1 text-[10px] text-muted-foreground uppercase tracking-wider">
                Basket
                <BasketScopeSelect scope={basketScope} className="h-8 w-[150px] text-xs" />
              </label>
              {isStale && !isCrossRunning && (
                <span className="text-[10px] text-amber-400" data-testid="study-stale-hint">
                  Settings changed — re-run to refresh
                </span>
              )}
              <Button onClick={handleRun} disabled={!canRun || isCrossRunning}
                data-testid="button-run-study" className={`h-8 ${isStale ? "ring-1 ring-amber-400/60" : ""}`}>
                <Play className="w-3.5 h-3.5 mr-1.5" />
                {mode === "cross" ? `Run on ${crossTickers.length}` : pairSetActive ? `Run on ${pairSet.pairs.length} pair${pairSet.pairs.length === 1 ? "" : "s"}` : mode === "pairs" ? "Run pair study" : "Run study"}
              </Button>
              {runConfig?.mode === "single" && singleResult && singleResult.events.length > 0 && (
                <Button variant="outline" onClick={exportSingleCsv} data-testid="button-download-csv" className="h-8">
                  <Download className="w-3.5 h-3.5 mr-1.5" /> CSV
                </Button>
              )}
              {runConfig?.mode === "pairs" && pairsResult && pairsResult.events.length > 0 && (
                <Button variant="outline" onClick={exportPairsCsv} data-testid="button-download-pairs-csv" className="h-8">
                  <Download className="w-3.5 h-3.5 mr-1.5" /> CSV
                </Button>
              )}
              {isCrossRun && sortedCrossResults && !isCrossRunning && (
                <>
                  <Button variant="outline" onClick={exportCrossCsv} data-testid="button-download-cross-csv" className="h-8">
                    <Download className="w-3.5 h-3.5 mr-1.5" /> Summary
                  </Button>
                  <Button variant="outline" onClick={exportCrossEventsCsv} data-testid="button-download-cross-events-csv" className="h-8">
                    <Download className="w-3.5 h-3.5 mr-1.5" /> All events
                  </Button>
                </>
              )}
            </div>
          </div>

          {universePin.state && mode === "cross" && (
            <UniversePinBanner pin={universePin} liveTickers={liveCrossSyms} available={crossPoolSyms} testIdPrefix="study-pin" />
          )}

          {outcomeRefusal && (
            <div className="text-[11px] text-amber-400" data-testid="study-outcome-refused">{outcomeRefusal}</div>
          )}

          {/* Conditions builder */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <Label className="text-xs text-muted-foreground">Conditions</Label>
              {conditions.length > 1 && (
                <Select value={combinator} onValueChange={(v) => setCombinator(v as "AND" | "OR")}>
                  <SelectTrigger className="h-7 w-[110px]" data-testid="select-combinator"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="AND">AND (all fire)</SelectItem>
                    <SelectItem value="OR">OR (any fires)</SelectItem>
                  </SelectContent>
                </Select>
              )}
              <Button variant="ghost" size="sm" onClick={() => setConditions(prev => [...prev, newStudyCondition("sigma")])}
                className="h-7 ml-auto" data-testid="button-add-condition">
                <Plus className="w-3.5 h-3.5 mr-1" /> Add condition
              </Button>
            </div>
            <div className="flex flex-col gap-2">
              {conditions.map((c, i) => (
                <div key={c.id} className="flex items-center gap-2">
                  {conditions.length > 1 && i > 0 && (
                    <span className="text-[10px] font-semibold text-muted-foreground px-1">{combinator}</span>
                  )}
                  <div className="flex-1">
                    <ConditionEditor cond={c}
                      onChange={updated => setConditions(prev => prev.map(x => x.id === c.id ? updated : x))}
                      onRemove={() => setConditions(prev => prev.filter(x => x.id !== c.id))}
                      canRemove={conditions.length > 1}
                      outcomeIsMetric={!!builderOutcome}
                      sampleSymbol={mode === "cross" ? crossTickers.find((t) => !t.priceOnly)?.ticker : ticker}
                      metricSymbols={mode === "single" ? metricCoverageSymbols(ticker) : undefined} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      {mode === "single" && ticker && (
        <MoveInspector
          symbol={ticker}
          displaySymbol={getBasketName(ticker)}
          tickerName={isBasketTicker(ticker)
            ? `${baskets.find((b: any) => `BASKET:${b.id}` === ticker)?.tickers.length ?? 0} tickers`
            : filteredTickers.find((t: any) => t.ticker === ticker)?.name ?? allTickers.find((t: any) => t.ticker === ticker)?.name ?? ""}
          sigmaWindow={conditions.find(c => c.type === "sigma")?.sigmaWindow ?? 60}
          sigmaBasis={conditions.find(c => c.type === "sigma")?.sigmaBasis ?? "rolling"}
          dates={dates} />
      )}

      {mode === "cross" && (
        <div className="px-3 py-1 flex items-start gap-2 flex-wrap border-b border-border/50" data-testid="study-group-scope">
          <GroupScopeSlot scope={group} />
          {groupLoad && !groupLoad.skippedWhy && !isCrossRunning && (
            <GroupRunNote loaded={groupLoad.loaded} total={groupLoad.total} missing={groupLoad.missing} stopped={groupLoad.stopped} testId="study-group-report" />
          )}
          {groupLoad?.skippedWhy && (
            <span className="text-[10px] text-yellow-400" data-testid="study-group-skipped">
              {groupLoad.total.toLocaleString()} price-only names were left out: {groupLoad.skippedWhy}.
            </span>
          )}
        </div>
      )}

      {mode === "cross" && (
        <BiggestMoves
          tickers={filteredTickers}
          sigmaWindow={conditions.find(c => c.type === "sigma")?.sigmaWindow ?? 60}
          sigmaBasis={conditions.find(c => c.type === "sigma")?.sigmaBasis ?? "rolling"}
          dates={dates} />
      )}

      {/* Results area */}
      {!runConfig && (
        <div className="flex flex-1 items-center justify-center text-muted-foreground text-sm">
          Configure conditions, then click <span className="mx-1 font-semibold">Run</span>.
        </div>
      )}

      {runConfig?.mode === "single" && isLoadingSingle && (
        <div className="flex flex-1 items-center justify-center text-muted-foreground text-sm">
          Computing event study…
        </div>
      )}

      {noDataSingle && (
        <div className="flex flex-1 items-center justify-center text-muted-foreground text-sm">
          No price data for this symbol.
        </div>
      )}

      {noOutcomeSingle && (
        <div className="flex flex-1 items-center justify-center text-muted-foreground text-sm" data-testid="study-outcome-no-metric">
          No {runConfig?.outcome?.metric} for this symbol (the outcome never falls back to price).
        </div>
      )}

      {runConfig?.mode === "single" && singleResult && !noOutcomeSingle && (
        <ResultStats run={runConfig} result={singleResult} triggerSummary={triggerSummary}
          showAllSingleEvents={showAllSingleEvents} setShowAllSingleEvents={setShowAllSingleEvents}
          barMode={runConfig.barMode} cf={cfSingleEvents} view={runView} />
      )}

      {runConfig?.mode === "pairs" && isLoadingPairs && (
        <div className="flex flex-1 items-center justify-center text-muted-foreground text-sm">
          Computing pair event study…
        </div>
      )}

      {noDataPairs && (
        <div className="flex flex-1 items-center justify-center text-muted-foreground text-sm">
          No overlapping price data for this pair.
        </div>
      )}

      {runConfig?.mode === "pairs" && pairsResult && runConfig.symbolB && (
        <ResultStats
          run={{ symbol: `${getBasketName(runConfig.symbol)}/${getBasketName(runConfig.symbolB)}`, conditions: runConfig.conditions, combinator: runConfig.combinator }}
          result={pairsResult} triggerSummary={triggerSummary}
          showAllSingleEvents={showAllSingleEvents} setShowAllSingleEvents={setShowAllSingleEvents}
          pairsTickerA={runConfig.symbol} pairsTickerB={runConfig.symbolB}
          barMode={runConfig.barMode} cf={cfPairsEvents} />
      )}

      {isCrossRun && (isCrossRunning || crossProgress) && (
        <Card>
          <CardContent className="py-3 text-sm flex items-center gap-3">
            <div className="flex-1">
              {isCrossRunning ? (isPairSetRun ? "Running event study across the pair set…" : "Running event study across universe…") : crossStopped ? "Cancelled" : "Complete"}
              {crossProgress && <span className="ml-2 text-muted-foreground">{crossProgress.done} / {crossProgress.total}</span>}
            </div>
            {isCrossRunning && (
              <Hinted id="shared-run-cancel">
                <Button size="sm" variant="destructive" className="h-7 text-[11px]" disabled={crossStopped} onClick={cancelCross} data-testid="study-cross-cancel">
                  {crossStopped ? "Stopping…" : "Cancel"}
                </Button>
              </Hinted>
            )}
            <div className="w-48 h-1.5 rounded bg-muted overflow-hidden">
              <div className="h-full bg-primary transition-all"
                style={{ width: crossProgress ? `${crossProgress.done / Math.max(1, crossProgress.total) * 100}%` : "0%" }} />
            </div>
          </CardContent>
        </Card>
      )}

      {isCrossRun && sortedCrossResults && !isCrossRunning && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant="outline">{triggerSummary}</Badge>
            <Badge variant="secondary">{crossResults?.length ?? 0} {crossUnit}s · {totalCrossEvents} events</Badge>
            <span className="text-xs text-muted-foreground">{(crossResults ?? []).filter(t => t.events > 0).length} {crossUnit}s had at least one match</span>
            {crossSkipped.length > 0 && <span className="text-xs text-amber-400" title={crossSkipped.join(", ")} data-testid="study-pair-skipped">{crossSkipped.length} pair{crossSkipped.length === 1 ? "" : "s"} skipped: no price data</span>}
            {!runView.isPrice && <Badge variant="outline" data-testid="study-outcome-badge">Outcome: {runView.label}</Badge>}
            {(() => {
              const noM = (crossResults ?? []).filter((r) => r.noMetric);
              return noM.length > 0 ? (
                <span className="text-xs text-amber-400" title={noM.map((r) => r.ticker).join(", ")} data-testid="study-outcome-no-metric-count">
                  {noM.length} {crossUnit}{noM.length === 1 ? "" : "s"}: no {runView.metric}
                </span>
              ) : null;
            })()}
            {(() => {
              const blk = (crossResults ?? []).filter((r) => r.mcBlocked?.length);
              return blk.length > 0 ? (
                <span className="text-xs text-amber-400" title={blk.map((r) => `${r.ticker}: ${r.mcBlocked!.join("; ")}`).join("\n")} data-testid="study-mc-blocked-count">
                  Metric condition off for {blk.length} {crossUnit}{blk.length === 1 ? "" : "s"} (no series or too sparse)
                </span>
              ) : null;
            })()}
          </div>

          {crossAggregate && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-semibold text-muted-foreground">Cross-sectional aggregate (average across {crossUnit}s)</CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                <div className="overflow-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="text-left text-muted-foreground border-b border-border">
                        {["agg-horizon", "agg-names", "agg-avgMean", "agg-medMean", "agg-avgPUp", "agg-avgVsAnyDay", "agg-pctBeating"].map(k => (
                          <th key={k} className="py-1.5 pr-3 font-medium align-bottom"><ColHead {...studyHead(k, crossColCtx)} /></th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {crossAggregate.map(row => (
                        <tr key={row.horizon} className="border-b border-border/50 hover:bg-muted/30">
                          <td className="py-1.5 pr-3 font-medium">{`${row.horizon} ${barWord(activeBarMode, row.horizon)}`}</td>
                          <td className="py-1.5 pr-3">{row.nTickers}</td>
                          <td className={`py-1.5 pr-3 font-semibold ${Number.isFinite(row.avgMean) && row.avgMean !== 0 ? toneCls(row.avgMean, runFmt.upGreen) : ""}`}>{runFmt.v(row.avgMean)}</td>
                          <td className="py-1.5 pr-3">{runFmt.v(row.medMean)}</td>
                          <td className={`py-1.5 pr-3 ${Number.isFinite(row.avgPup) && (row.avgPup >= 0.5) === runFmt.upGreen ? "text-chart-2" : "text-destructive"}`}>{Number.isFinite(row.avgPup) ? `${(row.avgPup * 100).toFixed(1)}%` : "—"}</td>
                          <td className={`py-1.5 pr-3 font-semibold ${Number.isFinite(row.avgEdge) && row.avgEdge !== 0 ? toneCls(row.avgEdge, runFmt.upGreen) : ""}`}>{Number.isFinite(row.avgEdge) ? runFmt.diff(row.avgEdge) : "—"}</td>
                          <td className="py-1.5 pr-3">{Number.isFinite(row.posEdgeFraction) ? `${(row.posEdgeFraction * 100).toFixed(0)}%` : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2 flex-wrap">
              <CardTitle className="text-xs font-semibold text-muted-foreground">Per-{crossUnit} ranked results</CardTitle>
              <div className="flex items-center gap-2">
                <Label className="text-xs text-muted-foreground">Rank horizon</Label>
                <Select value={String(effRankHorizon)} onValueChange={v => setRankHorizon(parseInt(v))}>
                  <SelectTrigger className="h-7 w-[90px]" data-testid="select-rank-horizon"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {horizons.map(h => <SelectItem key={h} value={String(h)}>{h}{barUnit}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent className="pt-0">
              <ColumnFilterBar cf={cfCross} shown={sortedCrossResults.length} total={crossResults?.length ?? 0} className="mb-1.5" />
              <div className="max-h-[600px] overflow-auto">
                <table className="w-full text-xs border-collapse" data-testid="study-cross-table">
                  <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                    <tr className="text-left text-muted-foreground border-b border-border">
                      <th className="py-1.5 pr-1 font-medium w-6"></th>
                      {(["ticker", "name", "events", "mean", "median", "pUp", "baseMean", "edge"] as const).map(k => (
                        <th key={k} className="py-1.5 pr-3 font-medium align-bottom">
                          <ColHead {...studyHead(k, crossColCtx)} active={sortKey === k} dir={sortDir} onSort={() => handleColSort(k)}
                            filter={<ColumnFilterButton cf={cfCross} columnKey={k} rows={crossResults ?? []} />} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sortedCrossResults.map(row => {
                      const stat = row.stats.find(x => x.horizon === effRankHorizon)!;
                      const base = row.baseline.find(x => x.horizon === effRankHorizon)!;
                      const edge = Number.isFinite(stat.mean) && Number.isFinite(base.mean) ? stat.mean - base.mean : NaN;
                      const edgeCls = Number.isFinite(edge) ? toneCls(edge, runFmt.upGreen) : "";
                      const meanCls = Number.isFinite(stat.mean) ? toneCls(stat.mean, runFmt.upGreen) : "";
                      const pUpCls = Number.isFinite(stat.pUp) ? (stat.pUp >= 0.5) === runFmt.upGreen ? "text-chart-2" : "text-destructive" : "";
                      const isExpanded = expandedTicker === row.ticker;
                      const hasEvents = row.events > 0;
                      const firstCond = runConfig.conditions[0];
                      const isSigmaOrGap = firstCond && (firstCond.type === "sigma" || firstCond.type === "gap" || isCalendarType(firstCond.type));
                      const crossEventRows = isExpanded && hasEvents ? cfCrossEvents.apply(row.eventRows) : row.eventRows;
                      return (
                        <React.Fragment key={row.ticker}>
                          <tr className="border-b border-border/50 hover:bg-muted/30" data-testid={`row-ticker-${row.ticker}`}>
                            <td className="py-1 pr-1 w-6 align-middle">
                              {hasEvents ? (
                                <button type="button" className="p-0.5 rounded hover:bg-muted"
                                  onClick={e => { e.stopPropagation(); setExpandedTicker(isExpanded ? null : row.ticker); }}
                                  data-testid={`button-expand-${row.ticker}`}
                                  aria-label={isExpanded ? "Collapse events" : "Expand events"}>
                                  {isExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                                </button>
                              ) : null}
                            </td>
                            <td className="py-1 pr-3 font-semibold cursor-pointer hover:underline"
                              onClick={() => {
                                const ab = isPairSetRun ? splitPairKey(row.ticker, new Set(pairSet.legs)) : null;
                                if (ab) pairToCharts(ab[0], ab[1], `Pair ${row.ticker}`, []);
                                else navigateToTicker(row.ticker);
                              }}
                              title="Open in Charts tab">{row.ticker}</td>
                            <td className="py-1 pr-3 text-muted-foreground truncate max-w-[220px]">{row.name}</td>
                            <td className="py-1 pr-3" title={row.mcBlocked?.length ? `Metric condition off: ${row.mcBlocked.join("; ")}` : undefined}>{row.events}{row.mcBlocked?.length ? " *" : ""}</td>
                            {row.noMetric ? (
                              <td colSpan={5} className="py-1 pr-3 text-muted-foreground italic" data-testid={`study-no-metric-${row.ticker}`}>no {runView.metric}</td>
                            ) : (
                              <>
                                <td className={`py-1 pr-3 font-semibold ${meanCls}`}>{runFmt.v(stat.mean)}</td>
                                <td className="py-1 pr-3">{runFmt.v(stat.median)}</td>
                                <td className={`py-1 pr-3 ${pUpCls}`}>{Number.isFinite(stat.pUp) ? `${(stat.pUp * 100).toFixed(1)}%` : "—"}</td>
                                <td className="py-1 pr-3 text-muted-foreground">{runFmt.v(base.mean)}</td>
                                <td className={`py-1 pr-3 font-semibold ${edgeCls}`}>{Number.isFinite(edge) ? runFmt.diff(edge) : "—"}</td>
                              </>
                            )}
                          </tr>
                          {isExpanded && hasEvents && (
                            <tr className="border-b border-border/50 bg-muted/20">
                              <td colSpan={9} className="p-0">
                                <div className="px-4 py-2">
                                  <div className="flex items-center justify-between mb-1">
                                    <div className="text-[10px] text-muted-foreground font-medium uppercase tracking-wide">
                                      {row.ticker} — {row.eventRows.length} signals (most recent first)
                                    </div>
                                    <div className="flex items-center gap-3">
                                      <Button variant="outline" size="sm" className="h-6 text-[10px] gap-1 px-2"
                                        onClick={() => {
                                          const signals = row.eventRows.map(ev => ({ date: ev.date, value: ev.triggerValue, direction: ev.triggerValue >= 0 ? "up" : "down", label: triggerSummary }));
                                          const pairLegs = isPairSetRun ? splitPairKey(row.ticker, new Set(pairSet.legs)) : null;
                                          if (pairLegs) { pairToCharts(pairLegs[0], pairLegs[1], `Pair ${row.ticker} · ${row.eventRows.length} signals · ${triggerSummary}`, signals); return; }
                                          (emitChartSignals as any)?.({ ticker: row.ticker, label: `Price Action · ${row.eventRows.length} signals · ${triggerSummary}`, signals });
                                        }}
                                        data-testid={`button-show-on-chart-${row.ticker}`}
                                        title="Jump to Charts and pin these signals on the price chart">
                                        <ChevronRight className="h-3 w-3" /> Show on chart
                                      </Button>
                                      <div className="text-[10px] text-muted-foreground">Click ticker to open in Charts</div>
                                    </div>
                                  </div>
                                  <ColumnFilterBar cf={cfCrossEvents} shown={crossEventRows.length} total={row.eventRows.length} className="mb-1" />
                                  <div className="max-h-60 overflow-auto border border-border/50 rounded">
                                    <table className="w-full text-[11px] border-collapse" data-testid={`study-cross-events-${row.ticker}`}>
                                      <thead className="sticky top-0 bg-card z-20 [&_th]:bg-card">
                                        <tr className="text-left text-muted-foreground border-b border-border">
                                          <th className="py-1 px-2 font-medium align-bottom"><ColHead {...studyHead("date")} filter={<ColumnFilterButton cf={cfCrossEvents} columnKey="date" rows={row.eventRows} />} /></th>
                                          <th className="py-1 px-2 font-medium align-bottom"><ColHead {...studyHead("trigger")} filter={<ColumnFilterButton cf={cfCrossEvents} columnKey="trigger" rows={row.eventRows} />} /></th>
                                          {horizons.map(h => <th key={h} className="py-1 px-2 font-medium align-bottom"><ColHead {...studyHead("fwd", { h, unit: barUnit, ...runMctx })} col={`h${h}`} filter={<ColumnFilterButton cf={cfCrossEvents} columnKey={`h${h}`} rows={row.eventRows} />} /></th>)}
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {crossEventRows.length === 0 && (
                                          <tr><td colSpan={2 + horizons.length} className="py-3 text-center text-muted-foreground">No rows match the column filters.</td></tr>
                                        )}
                                        {crossEventRows.slice().reverse().map((ev, idx) => (
                                          <tr key={`${ev.date}-${idx}`} className="border-b border-border/30 hover:bg-muted/30">
                                            <td className="py-0.5 px-2 font-mono">{ev.date}</td>
                                            <td className="py-0.5 px-2">{isSigmaOrGap ? pctFmt(ev.triggerValue) : numFmt(ev.triggerValue)}</td>
                                            {horizons.map(h => {
                                              const v = ev.fwd[h];
                                              const cls = v == null || v === 0 ? "" : toneCls(v, runFmt.upGreen);
                                              return <td key={h} className={`py-0.5 px-2 ${cls}`}>{runFmt.v(v ?? null)}</td>;
                                            })}
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                    {sortedCrossResults.length === 0 && (
                      <tr><td colSpan={9} className="py-6 text-center text-muted-foreground text-xs">
                        {(crossResults?.length ?? 0) > 0 ? "No rows match the column filters." : "No tickers returned data. Check universe filter."}
                      </td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="mt-2 text-[10px] text-muted-foreground">
                Click the chevron to see every signal date for a ticker. Click the ticker symbol to open it on the Charts tab.
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

// ── Move Inspector (single mode) ─────────────────────────────────────────────────
function MoveInspector({ symbol, displaySymbol, tickerName, sigmaWindow, sigmaBasis, dates }: {
  symbol: string; displaySymbol: string; tickerName: string;
  sigmaWindow: number; sigmaBasis: SigmaBasis; dates: string[];
}) {
  const disp = displaySymbol || symbol;
  // Workbook first; Yahoo/FMP proxy fallback for external symbols.
  const { data: series } = useQuery({
    queryKey: ["ticker-series-inspect", symbol],
    queryFn: async () => {
      if (!symbol) return null;
      try {
        const raw = await getTickerSlim(symbol, ["close", "open"]);
        const closes = extractColumn(raw, "close", dates.length);
        if (closes.length) return { dates, closes, opens: extractColumn(raw, "open", dates.length) };
      } catch { /* fall through */ }
      try {
        const resp = await fetch(`${API_BASE}/api/yahoo-prices/${encodeURIComponent(symbol)}`);
        if (!resp.ok) return null;
        const j = await resp.json();
        const closes: number[] = (j.adjCloses?.length ? j.adjCloses : j.closes) ?? [];
        if (!j.dates?.length || !closes.length) return null;
        return { dates: j.dates as string[], closes: closes as (number | null)[], opens: (j.opens ?? []) as (number | null)[] };
      } catch { return null; }
    },
    enabled: !!symbol && dates.length > 0,
  });
  const [customMove, setCustomMove] = useState("");
  const [customSigma, setCustomSigma] = useState("");

  const info = useMemo(() => {
    if (!series) return null;
    const { dates, closes: close, opens: open } = series;
    if (!close.length) return null;
    let lastIdx = -1;
    for (let i = close.length - 1; i >= 1; i--) {
      if (close[i] != null && close[i - 1] != null && (close[i - 1] as number) > 0) { lastIdx = i; break; }
    }
    if (lastIdx < 1) return null;
    const lastDate = dates[lastIdx] ?? "";
    const prevClose = close[lastIdx - 1] as number;
    const lastClose = close[lastIdx] as number;
    const lastOpen = open[lastIdx];
    const lastMovePct = prevClose > 0 ? (lastClose / prevClose - 1) * 100 : NaN;
    const gapPct = prevClose > 0 && lastOpen != null && Number.isFinite(lastOpen) ? ((lastOpen as number) / prevClose - 1) * 100 : NaN;
    const window = Math.max(20, Math.floor(sigmaWindow || 60));
    const lastInspect = Number.isFinite(lastMovePct) ? computeSigmaInspect(close, lastIdx, lastMovePct, window, sigmaBasis) : null;
    const gapInspect = Number.isFinite(gapPct) ? computeSigmaInspect(close, lastIdx, gapPct, window, sigmaBasis) : null;
    const custom = parseFloat(customMove);
    const customInspect = Number.isFinite(custom) && custom !== 0 ? computeSigmaInspect(close, lastIdx, custom, window, sigmaBasis) : null;
    return {
      lastDate, lastClose, prevClose, lastOpen, lastMovePct, gapPct,
      lastInspect, gapInspect, customInspect,
      refCtx: lastInspect ?? gapInspect ?? customInspect ?? null,
      window,
    };
  }, [series, sigmaWindow, sigmaBasis, customMove]);

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-semibold flex items-center gap-2">
          <Activity className="w-4 h-4 text-primary" /> Move Inspector
          <span className="text-[11px] font-normal text-muted-foreground">
            What sigma is this move? (μ/σ basis: {sigmaBasis === "full" ? "full history" : `rolling ${info?.window ?? sigmaWindow}d`})
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        {info ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <MoveCard label={`Latest close (${info.lastDate})`} sub={`${disp} — ${tickerName}`} pct={info.lastMovePct} ctx={info.lastInspect} basis={sigmaBasis} />
            <MoveCard label="Latest overnight gap" sub="Prev close → today's open" pct={info.gapPct} ctx={info.gapInspect} basis={sigmaBasis} />
            <div className="rounded-md border border-border p-2 space-y-1.5">
              <div className="text-[10px] text-muted-foreground uppercase tracking-wide font-medium">Custom move — enter %</div>
              <Input value={customMove} onChange={e => setCustomMove(e.target.value)} placeholder="e.g. 2 or -3.5" className="h-7 text-xs" data-testid="input-custom-move" />
              {info.customInspect ? (
                <SigmaContext ctx={info.customInspect} compact basis={sigmaBasis} />
              ) : (
                <div className="text-[10px] text-muted-foreground">Type a % move (positive or negative) to see what sigma it represents for {disp} today.</div>
              )}
            </div>
          </div>
        ) : (
          <div className="text-xs text-muted-foreground py-2">Loading {disp}…</div>
        )}
        {info?.refCtx && (
          <SigmaTable mu={info.refCtx.mu} sigma={info.refCtx.sigma} basis={sigmaBasis} window={info.window}
            totalDays={info.refCtx.totalDays} customSigma={customSigma} setCustomSigma={setCustomSigma} />
        )}
      </CardContent>
    </Card>
  );
}

function SigmaTable({ mu, sigma, basis, window, totalDays, customSigma, setCustomSigma }: {
  mu: number; sigma: number; basis: SigmaBasis; window: number; totalDays: number;
  customSigma: string; setCustomSigma: (v: string) => void;
}) {
  const ks = [1, 1.5, 2, 2.5, 3];
  const cs = parseFloat(customSigma);
  const hasCustom = Number.isFinite(cs) && cs !== 0;
  const up = hasCustom ? mu + cs * sigma : NaN;
  const down = hasCustom ? mu - cs * sigma : NaN;
  const fmt = (v: number) => Number.isFinite(v) ? `${v > 0 ? "+" : ""}${v.toFixed(2)}%` : "—";
  const basisTxt = basis === "full" ? `full history, ${totalDays} days` : `rolling ${window} days`;
  return (
    <div className="mt-3 rounded-md border border-border p-2 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-[10px] text-muted-foreground uppercase tracking-wide font-medium">Std dev → % move</div>
        <span className="text-[10px] text-muted-foreground">
          {basis === "full"
            ? `full-history μ=${mu.toFixed(2)}%, σ=${sigma.toFixed(2)}% over ${totalDays} days`
            : `rolling μ=${mu.toFixed(2)}%, σ=${sigma.toFixed(2)}% over last ${window}d`}
        </span>
      </div>
      <div className="overflow-auto">
        <table className="w-full text-[11px] border-collapse">
          <thead>
            <tr className="text-left text-muted-foreground border-b border-border">
              <th className="py-1 pr-3 font-medium align-bottom"><ColHead {...studyHead("sig-dir", { basis: basisTxt })} /></th>
              {ks.map(k => <th key={k} className="py-1 pr-3 font-medium align-bottom tabular-nums"><ColHead {...studyHead("sig-k", { basis: basisTxt, k })} col={`sig-k${k}`} /></th>)}
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-border/50">
              <td className="py-1 pr-3 text-chart-2 font-medium">Up (avg + k std dev)</td>
              {ks.map(k => <td key={k} className="py-1 pr-3 tabular-nums text-chart-2 font-semibold" data-testid={`sigma-up-${k}`}>{fmt(mu + k * sigma)}</td>)}
            </tr>
            <tr>
              <td className="py-1 pr-3 text-destructive font-medium">Down (avg − k std dev)</td>
              {ks.map(k => <td key={k} className="py-1 pr-3 tabular-nums text-destructive font-semibold" data-testid={`sigma-down-${k}`}>{fmt(mu - k * sigma)}</td>)}
            </tr>
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-[10px] text-muted-foreground uppercase tracking-wide font-medium">Custom std dev → %</div>
        <Input value={customSigma} onChange={e => setCustomSigma(e.target.value)} placeholder="e.g. 2.5 or -1.8" className="h-7 text-xs w-36 shrink-0 px-2" data-testid="input-custom-sigma" />
        {hasCustom ? (
          <div className="flex items-center gap-3 text-[11px] tabular-nums">
            <span>
              <span className="text-muted-foreground">Up ({cs >= 0 ? "+" : ""}{cs}σ): </span>
              <span className="text-chart-2 font-semibold" data-testid="sigma-custom-up">{fmt(up)}</span>
            </span>
            <span>
              <span className="text-muted-foreground">Down ({cs >= 0 ? "-" : "+"}{Math.abs(cs)}σ): </span>
              <span className="text-destructive font-semibold" data-testid="sigma-custom-down">{fmt(down)}</span>
            </span>
          </div>
        ) : (
          <span className="text-[10px] text-muted-foreground">Enter a sigma multiple to see the corresponding ±% threshold.</span>
        )}
      </div>
    </div>
  );
}

function MoveCard({ label, sub, pct, ctx, basis }: {
  label: string; sub?: string; pct: number; ctx: SigmaInspect | null; basis: SigmaBasis;
}) {
  const cls = !Number.isFinite(pct) || pct === 0 ? "" : pct > 0 ? "text-chart-2" : "text-destructive";
  return (
    <div className="rounded-md border border-border p-2 space-y-1.5">
      <div className="text-[10px] text-muted-foreground uppercase tracking-wide font-medium">{label}</div>
      {sub && <div className="text-[10px] text-muted-foreground truncate">{sub}</div>}
      <div className={`text-xl font-semibold tabular-nums ${cls}`}>{Number.isFinite(pct) ? `${pct > 0 ? "+" : ""}${pct.toFixed(2)}%` : "—"}</div>
      {ctx ? (
        <SigmaContext ctx={ctx} basis={basis} />
      ) : (
        <div className="text-[10px] text-muted-foreground">Not enough history for sigma calc.</div>
      )}
    </div>
  );
}

function SigmaContext({ ctx, compact = false, basis }: {
  ctx: SigmaInspect; compact?: boolean; basis: SigmaBasis;
}) {
  const zLabel = `${ctx.z >= 0 ? "+" : ""}${ctx.z.toFixed(2)}σ`;
  const pctile = (ctx.percentileAbs * 100).toFixed(1);
  const freq = ctx.oneInNDays >= 252
    ? `1 in ~${(ctx.oneInNDays / 252).toFixed(1)} years`
    : ctx.oneInNDays >= 21
    ? `1 in ~${(ctx.oneInNDays / 21).toFixed(1)} months`
    : `1 in ~${Math.round(ctx.oneInNDays)} days`;
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center gap-1.5">
        <span className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[11px] font-semibold tabular-nums ${sigmaZClass(ctx.absZ)}`} data-testid="badge-sigma">{zLabel}</span>
        <span className="text-[10px] text-muted-foreground">|z|={ctx.absZ.toFixed(2)}</span>
      </div>
      {!compact && (
        <div className="text-[10px] text-muted-foreground">
          {basis === "full" ? "Full-history" : "Rolling"} μ={ctx.mu.toFixed(2)}%, σ={ctx.sigma.toFixed(2)}%
          {basis === "full" ? ` over ${ctx.totalDays} days` : ` over last ${ctx.window}d`}
        </div>
      )}
      <div className="text-[10px] text-muted-foreground">
        |move| percentile: <span className="font-semibold">{pctile}%</span> · {ctx.countAtLeastAbs} of {ctx.totalDays} days
      </div>
      <div className="text-[10px] text-muted-foreground">
        Historical frequency: <span className="font-semibold">{freq}</span>
      </div>
    </div>
  );
}

// ── Biggest moves today (cross mode) ─────────────────────────────────────────────
function BiggestMoves({ tickers, sigmaWindow, sigmaBasis, dates }: {
  tickers: Array<{ ticker: string; name: string }>; sigmaWindow: number; sigmaBasis: SigmaBasis; dates: string[];
}) {
  const [rows, setRows] = useState<any[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [sortMode, setSortMode] = useState("absSigma");

  const load = useCallback(async () => {
    if (!tickers.length || !dates.length) return;
    setLoading(true); setRows(null);
    const window = Math.max(20, Math.floor(sigmaWindow || 60));
    const out: any[] = [];
    const batchSize = 8;
    let i = 0;
    async function worker() {
      while (i < tickers.length) {
        const idx = i++;
        const t = tickers[idx];
        try {
          const raw = await getTickerSlim(t.ticker, ["close", "open"]);
          const close = extractColumn(raw, "close", dates.length);
          const open = extractColumn(raw, "open", dates.length);
          if (!close.length) continue;
          let lastIdx = -1;
          for (let k = close.length - 1; k >= 1; k--) {
            if (close[k] != null && close[k - 1] != null && (close[k - 1] as number) > 0) { lastIdx = k; break; }
          }
          if (lastIdx < 1) continue;
          const prevClose = close[lastIdx - 1] as number;
          const pct = ((close[lastIdx] as number) / prevClose - 1) * 100;
          const openVal = open[lastIdx];
          const gap = openVal != null && Number.isFinite(openVal) && prevClose > 0 ? ((openVal as number) / prevClose - 1) * 100 : NaN;
          const sigma = Number.isFinite(pct) ? computeSigmaInspect(close, lastIdx, pct, window, sigmaBasis) : null;
          const gapSigma = Number.isFinite(gap) ? computeSigmaInspect(close, lastIdx, gap, window, sigmaBasis) : null;
          out.push({ ticker: t.ticker, name: t.name, date: dates[lastIdx] ?? "", pct, gap, sigma, gapSigma });
        } catch {}
      }
    }
    await Promise.all(Array.from({ length: batchSize }, () => worker()));
    setRows(out); setLoading(false);
  }, [tickers, dates, sigmaWindow, sigmaBasis]);

  const sorted = useMemo(() => {
    if (!rows) return null;
    const arr = rows.slice();
    const key = (r: any) => sortMode === "absSigma" ? (r.sigma?.absZ ?? -Infinity)
      : sortMode === "sigma" ? (r.sigma?.z ?? -Infinity)
      : sortMode === "absPct" ? Math.abs(r.pct) : r.pct;
    arr.sort((a, b) => key(b) - key(a));
    return arr;
  }, [rows, sortMode]);

  // Header click-sort layered on top of the sortMode <Select>; when no header
  // is active (initial key ""), the Select order is preserved.
  const moveSort = useTableSort<any>("", "desc", "desc", "studyfamily-moves");
  const moveFilterCols = useMemo<FilterColumn<any>[]>(() => [
    { key: "ticker", type: "text", label: studyFilterLabel("mv-ticker"), get: (r) => r.ticker },
    { key: "name", type: "text", label: studyFilterLabel("mv-name"), get: (r) => r.name },
    { key: "date", type: "date", label: studyFilterLabel("mv-date"), get: (r) => r.date },
    { key: "pct", type: "num", label: studyFilterLabel("pct"), get: (r) => r.pct },
    { key: "sigma", type: "num", label: studyFilterLabel("sigma"), get: (r) => r.sigma?.z },
    { key: "pctile", type: "num", label: studyFilterLabel("pctile"), get: (r) => (r.sigma ? r.sigma.percentileAbs * 100 : null) },
    { key: "freq", type: "num", label: studyFilterLabel("freq"), get: (r) => r.sigma?.oneInNDays },
    { key: "gap", type: "num", label: studyFilterLabel("gap"), get: (r) => r.gap },
    { key: "gapSigma", type: "num", label: studyFilterLabel("gapSigma"), get: (r) => r.gapSigma?.z },
  ], []);
  const moveColCtx = { basis: sigmaBasis === "full" ? "full history" : `rolling ${Math.max(20, Math.floor(sigmaWindow || 60))} days` };
  const cfMoves = useColumnFilters(moveFilterCols, { persistKey: "study-moves" });

  // Workspace save/restore for this panel's own sort/filter controls.
  const serializeMoves = useCallback(() => ({
    sortMode, sortKey: moveSort.sortKey, sortDir: moveSort.sortDir, colFilters: cfMoves.filters,
  }), [sortMode, moveSort.sortKey, moveSort.sortDir, cfMoves.filters]);
  const { setSort: setMoveSort } = moveSort;
  const restoreMoves = useCallback((s: any) => {
    if (!s) return;
    if (["absSigma", "sigma", "absPct", "pct"].includes(s.sortMode)) setSortMode(s.sortMode);
    if (typeof s.sortKey === "string" && (s.sortDir === "asc" || s.sortDir === "desc")) setMoveSort(s.sortKey, s.sortDir);
    if (s.colFilters !== undefined) cfMoves.setAll(s.colFilters);
  }, [setMoveSort, cfMoves.setAll]);
  useWorkspaceTab("event-lab:study:moves", serializeMoves, restoreMoves);
  const baseMoves = sorted ?? [];
  const displaySorted = sorted
    ? moveSort.apply(cfMoves.apply(sorted), (r, key) => {
        switch (key) {
          case "ticker": return r.ticker;
          case "name": return r.name;
          case "date": return r.date;
          case "pct": return r.pct;
          case "sigma": return r.sigma?.z ?? null;
          case "pctile": return r.sigma?.percentileAbs ?? null;
          case "freq": return r.sigma?.oneInNDays ?? null;
          case "gap": return r.gap;
          case "gapSigma": return r.gapSigma?.z ?? null;
          default: return null;
        }
      })
    : null;

  const latestDate = sorted && sorted.length > 0 ? sorted[0].date : "";

  return (
    <Card>
      <CardHeader className="pb-2 flex flex-row items-center justify-between flex-wrap gap-2">
        <CardTitle className="text-sm font-semibold flex items-center gap-2">
          <Activity className="w-4 h-4 text-primary" /> Biggest moves today
          <span className="text-[11px] font-normal text-muted-foreground">
            Ranks {tickers.length} tickers by the sigma of their latest move (μ/σ basis: {moveColCtx.basis})
          </span>
        </CardTitle>
        <div className="flex items-center gap-2">
          {sorted && latestDate && <span className="text-[10px] text-muted-foreground">Latest close date: {latestDate}</span>}
          <Select value={sortMode} onValueChange={v => setSortMode(v)}>
            <SelectTrigger className="h-7 w-[130px]" data-testid="select-sort-mode"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="absSigma">|sigma| desc</SelectItem>
              <SelectItem value="sigma">sigma desc</SelectItem>
              <SelectItem value="absPct">|% move| desc</SelectItem>
              <SelectItem value="pct">% move desc</SelectItem>
            </SelectContent>
          </Select>
          <Button onClick={load} disabled={loading} size="sm" className="h-7" data-testid="button-run-inspector">
            {loading ? "Loading…" : "Load moves"}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="pt-0">
        {displaySorted ? (
          baseMoves.length === 0 ? (
            <div className="text-xs text-muted-foreground py-2">No tickers returned data.</div>
          ) : (
            <>
            <ColumnFilterBar cf={cfMoves} shown={displaySorted.length} total={baseMoves.length} className="mb-1.5" />
            <div className="max-h-[400px] overflow-auto">
              <table className="w-full text-xs border-collapse" data-testid="study-moves-table">
                <thead className="sticky top-0 bg-card z-20 [&_th]:bg-card">
                  <tr className="text-left text-muted-foreground border-b border-border">
                    {([["ticker", "mv-ticker"], ["name", "mv-name"], ["date", "mv-date"], ["pct", "pct"], ["sigma", "sigma"], ["pctile", "pctile"], ["freq", "freq"], ["gap", "gap"], ["gapSigma", "gapSigma"]] as const).map(([key, cat]) => {
                      const h = studyHead(cat, moveColCtx);
                      return (
                        <th key={key} className="py-1.5 pr-3 font-medium align-bottom">
                          <SortHeader label={h.label} hint={h.hint} hintId={`col-study-moves-${key}`} columnKey={key} sort={moveSort}
                            filter={<ColumnFilterButton cf={cfMoves} columnKey={key} rows={baseMoves} />} />
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {displaySorted.length === 0 && (
                    <tr><td colSpan={9} className="py-4 text-center text-muted-foreground">No rows match the column filters.</td></tr>
                  )}
                  {displaySorted.map(r => {
                    const pctCls = !Number.isFinite(r.pct) || r.pct === 0 ? "" : r.pct > 0 ? "text-chart-2" : "text-destructive";
                    const gapCls = !Number.isFinite(r.gap) || r.gap === 0 ? "" : r.gap > 0 ? "text-chart-2" : "text-destructive";
                    const pctile = r.sigma ? `${(r.sigma.percentileAbs * 100).toFixed(1)}%` : "—";
                    const freq = r.sigma
                      ? r.sigma.oneInNDays >= 252 ? `1/${(r.sigma.oneInNDays / 252).toFixed(1)}y`
                      : r.sigma.oneInNDays >= 21 ? `1/${(r.sigma.oneInNDays / 21).toFixed(1)}mo`
                      : `1/${Math.round(r.sigma.oneInNDays)}d`
                      : "—";
                    return (
                      <tr key={r.ticker} className="border-b border-border/50 hover:bg-muted/30 cursor-pointer"
                        onClick={() => navigateToTicker(r.ticker)} data-testid={`row-move-${r.ticker}`}>
                        <td className="py-1 pr-3 font-semibold">{r.ticker}</td>
                        <td className="py-1 pr-3 text-muted-foreground truncate max-w-[200px]">{r.name}</td>
                        <td className="py-1 pr-3 text-muted-foreground font-mono text-[10px]">{r.date}</td>
                        <td className={`py-1 pr-3 font-semibold ${pctCls}`}>{Number.isFinite(r.pct) ? `${r.pct > 0 ? "+" : ""}${r.pct.toFixed(2)}%` : "—"}</td>
                        <td className="py-1 pr-3">
                          {r.sigma ? (
                            <span className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[11px] font-semibold tabular-nums ${sigmaZClass(r.sigma.absZ)}`}>
                              {r.sigma.z >= 0 ? "+" : ""}{r.sigma.z.toFixed(2)}σ
                            </span>
                          ) : "—"}
                        </td>
                        <td className="py-1 pr-3 text-muted-foreground">{pctile}</td>
                        <td className="py-1 pr-3 text-muted-foreground">{freq}</td>
                        <td className={`py-1 pr-3 ${gapCls}`}>{Number.isFinite(r.gap) ? `${r.gap > 0 ? "+" : ""}${r.gap.toFixed(2)}%` : "—"}</td>
                        <td className="py-1 pr-3">
                          {r.gapSigma ? (
                            <span className={`inline-flex items-center px-1 py-0.5 rounded border text-[10px] font-semibold tabular-nums ${sigmaZClass(r.gapSigma.absZ)}`}>
                              {r.gapSigma.z >= 0 ? "+" : ""}{r.gapSigma.z.toFixed(2)}σ
                            </span>
                          ) : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          )
        ) : (
          <div className="text-xs text-muted-foreground py-2">
            Click <span className="font-semibold">Load moves</span> to compute the latest daily move and sigma across {tickers.length} tickers.
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** File-name tag for a metric-outcome export ("_P-FFO-FY2_pct" / "_Dividend-Yield_bp"): the CSV
 *  headers stay the machine headers (CSV policy), so the file name says what the Fwd_ columns hold. */
function csvTag(run: RunConfig | null): string {
  const o = run?.outcome;
  if (!o) return "";
  const slug = o.metric.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `_${slug}_${o.mode === "pct" ? "pct" : o.unit || "level"}`;
}

function downloadCsv(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
