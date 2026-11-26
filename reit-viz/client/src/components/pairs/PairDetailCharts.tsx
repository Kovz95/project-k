// Per-series detail stack (ratio + rolling z, synced, with the indicator
// suite) and the generic full-screen series overlay built on it. Used by
// ~10 pages; moved out of pages/PairRatios.tsx in phase X0 of
// docs/valuation-pairs-consolidation-plan.md.
import { useState, useEffect, useMemo, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ChevronLeft } from "lucide-react";
import { MiniChart, PairsHiddenSubPanes, usePairChartSync, pairPanelFrequency, type PairChartFreq } from "@/components/pairs/MiniChart";
import IndicatorsPanel, { cloneIndicators } from "@/components/IndicatorsPanel";
import { getInstances, setInstances } from "@/lib/indicatorInstances";
import type { ActiveIndicators } from "@/components/ChartPane";
import { TrendingUp } from "lucide-react";
import { useFreshnessAxis, staleSince } from "@/lib/freshness";
import { PairLegSentiment } from "@/components/pairs/PairLegSentiment";

// ---------------------------------------------------------------------------
// PairRatioChart component — the detail view's ratio + z charts are the SAME
// MiniChart the Compare (/pairs) tab uses, so the full Charts-tab indicator
// suite (panel, sub-panes with resize/maximize/hide/close, patterns, fractal,
// registry overlays) works here too. Range/crosshair sync + pan/zoom
// preservation come with MiniChart/usePairChartSync.
// ---------------------------------------------------------------------------
interface PairRatioChartProps {
  ratioSeries: { time: string; value: number }[];
  zScoreSeries: { time: string; value: number | null }[];
  ratioTitle: string;
  zScoreTitle: string;
  /** Lifted to the page + persisted in the workspace (keys: pr-ratio / pr-z). */
  indicatorsMap: Record<string, ActiveIndicators>;
  onChangeIndicatorsMap: (updater: (prev: Record<string, ActiveIndicators>) => Record<string, ActiveIndicators>) => void;
  /** Optional static guides on the TOP chart (e.g. Div Spread's mean/±σ/±2σ). */
  ratioRefLines?: { value: number; color: string; style: number; label?: string }[];
  /** Pair Rank ladder detail (plan L2): one chart per rung stacked ABOVE the z chart in place of
   *  the single ratio chart. Each entry owns its id (indicator map key), its initial display
   *  frequency and a caption (the rung's verdict + why) rendered over the chart. */
  stack?: StackedChart[];
  /** localStorage key that remembers the chosen 1M…Max range, so the next series opens on the
   *  same window (Pair Rank). Without it every series opens on its full history. */
  rangeStorageKey?: string;
  /** Initial D/W/M of the single ratio + z charts (Pair Rank: the run's frequency, so a weekly
   *  run's detail opens on weekly bars). The per-chart chip still overrides it. */
  initialFreq?: PairChartFreq;
  /** The pair's two tickers: shows each leg's short interest and Buy% as context in the
   *  toolbar (PairLegSentiment). Omit for series that aren't a two-name pair. */
  legs?: { a: string; b: string };
}

// Same set as the Charts toolbar (ChartArea), counted back from the last data date.
const RANGES: { label: string; months: number | "ytd" | null }[] = [
  { label: "1M", months: 1 }, { label: "3M", months: 3 }, { label: "6M", months: 6 }, { label: "YTD", months: "ytd" },
  { label: "1Y", months: 12 }, { label: "2Y", months: 24 }, { label: "3Y", months: 36 }, { label: "5Y", months: 60 },
  { label: "10Y", months: 120 }, { label: "Max", months: null },
];

const EMPTY_PR_INDICATORS: ActiveIndicators = {};

// Same 0/±2σ dashed guides the old bespoke z chart drew.
const Z_REF_LINES = [
  { value: 0, color: "rgba(148,163,184,0.4)", style: 2 },
  { value: 2, color: "rgba(239,68,68,0.3)", style: 2 },
  { value: -2, color: "rgba(34,197,94,0.3)", style: 2 },
];

// ── Generic full-screen series detail overlay ──
// Heading + Now/z chips + the PairDetailCharts stack, with the rolling-z
// companion computed internally (population σ, min 30 obs; zWindow=Infinity →
// expanding) and indicator picks persisted to localStorage. Lets pages whose
// pair/derived series need the indicator suite (Oscillators, RS Engine) skip
// the overlay plumbing entirely.
export function PairSeriesDetailOverlay({ onBack, heading, subtitle, series, seriesTitle, zWindow = 252, zTitle = "Z-Score (rolling 1Y window)", refLines, storageKey, testid, fmt, metric = "" }: {
  onBack: () => void;
  heading: string;
  subtitle?: string;
  /** undefined = loading, [] = no data */
  series: { time: string; value: number }[] | undefined;
  seriesTitle: string;
  zWindow?: number;
  zTitle?: string;
  refLines?: { value: number; color: string; style: number; label?: string }[];
  storageKey: string;
  testid: string;
  fmt?: (v: number) => string;
  /** Metric behind the series — picks the freshness window ("" = daily). */
  metric?: string;
}) {
  const [indicators, setIndicators] = useState<Record<string, ActiveIndicators>>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) return JSON.parse(raw);
    } catch {}
    return {};
  });
  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(indicators)); } catch {}
  }, [storageKey, indicators]);

  const zData = useMemo(() => {
    const s = series ?? [];
    const n = s.length;
    if (n < 30) return { z: [] as { time: string; value: number | null }[], lastZ: null as number | null };
    const pre = new Float64Array(n + 1);
    const pre2 = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) {
      pre[i + 1] = pre[i] + s[i].value;
      pre2[i + 1] = pre2[i] + s[i].value * s[i].value;
    }
    const z = s.map((pt, i) => {
      const lo = Number.isFinite(zWindow) ? Math.max(0, i - zWindow + 1) : 0;
      const cnt = i - lo + 1;
      if (cnt < 30) return { time: pt.time, value: null as number | null };
      const mean = (pre[i + 1] - pre[lo]) / cnt;
      const sd = Math.sqrt(Math.max(0, (pre2[i + 1] - pre2[lo]) / cnt - mean * mean));
      if (sd < 1e-9) return { time: pt.time, value: null as number | null };
      return { time: pt.time, value: (pt.value - mean) / sd };
    });
    let lastZ: number | null = null;
    for (let i = z.length - 1; i >= 0; i--) {
      if (z[i].value != null) { lastZ = z[i].value; break; }
    }
    return { z, lastZ };
  }, [series, zWindow]);

  // A stale last point isn't "Now" (shared freshness rule): show when the
  // data ends instead of an old value and its z.
  const freshAxis = useFreshnessAxis();
  const dataEnds = useMemo(() => staleSince(series, metric, freshAxis), [series, metric, freshAxis]);
  const now = series?.length && !dataEnds ? series[series.length - 1].value : null;
  const fmtVal = fmt ?? ((v: number) => v.toFixed(4));
  return (
    <div className="fixed inset-0 z-[60] bg-background flex flex-col" data-testid={testid}>
      <div className="flex items-center gap-3 px-3 py-2 border-b border-border flex-shrink-0 flex-wrap">
        <button
          className="flex items-center gap-1 px-2 py-1 rounded text-[11px] text-muted-foreground hover:text-foreground hover:bg-accent"
          onClick={onBack}
          data-testid={`${testid}-back`}
        >
          <ChevronLeft className="w-3 h-3" /> Back
        </button>
        <div className="text-sm font-bold font-mono">{heading}</div>
        {subtitle && <span className="text-xs text-muted-foreground">{subtitle}</span>}
        <div className="flex items-center gap-2 ml-auto font-mono text-[10px]">
          {dataEnds && (
            <span className="border border-amber-500/30 rounded px-2 py-1 text-amber-400" title="The last data point is too old to count as current; the charts keep the history." data-testid={`${testid}-stale`}>
              No current data · ends {dataEnds}
            </span>
          )}
          {now != null && (
            <span className="border border-border/30 rounded px-2 py-1">
              <span className="text-muted-foreground">Now </span>
              <span className="font-bold">{fmtVal(now)}</span>
            </span>
          )}
          {zData.lastZ != null && !dataEnds && (
            <span className="border border-border/30 rounded px-2 py-1">
              <span className="text-muted-foreground">z </span>
              <span className={`font-bold ${zData.lastZ >= 0 ? "text-red-400" : "text-emerald-400"}`}>
                {zData.lastZ.toFixed(2)}
              </span>
            </span>
          )}
        </div>
      </div>
      {series === undefined ? (
        <div className="flex items-center justify-center flex-1 text-muted-foreground text-sm">Loading…</div>
      ) : series.length >= 30 ? (
        <PairDetailCharts
          ratioSeries={series}
          zScoreSeries={zData.z}
          ratioTitle={`${seriesTitle} (${series.length} pts)`}
          zScoreTitle={zTitle}
          ratioRefLines={refLines}
          indicatorsMap={indicators}
          onChangeIndicatorsMap={setIndicators}
        />
      ) : (
        <div className="flex items-center justify-center flex-1 text-muted-foreground text-sm">
          Insufficient overlapping history for this pair.
        </div>
      )}
    </div>
  );
}

export interface StackedChart {
  id: string;
  title: string;
  data: { time: string; value: number }[];
  freq?: PairChartFreq;
  caption?: ReactNode;
  testid?: string;
}

/** Fingerprint of a series for "a new series arrived" (values too: an A/B swap keeps dates and length). */
export function seriesFp(d: { time: string; value: number | null }[]): string {
  return `${d.length}:${d[0]?.value ?? ""}:${d[d.length - 1]?.time ?? ""}:${d[d.length - 1]?.value ?? ""}`;
}

/** The Charts-toolbar range set (1M…Max) for a group of synced pair charts. `applyRange` comes from
 *  usePairChartSync. When `dataFp` changes (a new series) the chosen range is re-applied once the
 *  charts have fit. `storageKey` remembers the choice across series. */
export function PairRangeButtons({ applyRange, dataFp, storageKey, className = "" }: {
  applyRange: (months: number | "ytd" | null) => boolean;
  dataFp: string;
  storageKey?: string;
  className?: string;
}) {
  const [range, setRange] = useState<string>(() => {
    if (!storageKey) return "Max";
    try { const v = localStorage.getItem(storageKey); if (v && RANGES.some((r) => r.label === v)) return v; } catch {}
    return "Max";
  });
  const pickRange = (label: string) => {
    setRange(label);
    if (storageKey) { try { localStorage.setItem(storageKey, label); } catch {} }
    // Clicking the active range again resets the zoom to it.
    applyRange(RANGES.find((r) => r.label === label)?.months ?? null);
  };
  const rangeRef = useRef(range);
  rangeRef.current = range;
  // Max too: date-synced charts with different start dates would otherwise open on the first
  // chart's history; Max spans the earliest start of them all.
  useEffect(() => {
    const timers = [150, 600].map((ms) => window.setTimeout(() => applyRange(RANGES.find((r) => r.label === rangeRef.current)?.months ?? null), ms));
    return () => timers.forEach(clearTimeout);
  }, [dataFp, applyRange]);
  return (
    <div className={`flex flex-wrap gap-0.5 ${className}`} data-testid="pair-detail-ranges">
      {RANGES.map((r) => (
        <Button
          key={r.label}
          variant={range === r.label ? "default" : "ghost"}
          size="sm"
          className="h-6 px-1.5 text-[11px]"
          onClick={() => pickRange(r.label)}
          title={r.months == null ? "Whole history" : `Last ${r.label} up to the last data date${range === r.label ? " (click again to reset the zoom)" : ""}`}
          data-testid={`pair-detail-range-${r.label}`}
        >
          {r.label}
        </Button>
      ))}
    </div>
  );
}

// Exported for the Heatmap Pair Matrix detail overlay (same contract).
export function PairDetailCharts({ ratioSeries, zScoreSeries, ratioTitle, zScoreTitle, indicatorsMap, onChangeIndicatorsMap, ratioRefLines, stack, rangeStorageKey, initialFreq, legs }: PairRatioChartProps) {
  // A rung stack mixes bar counts (weekly display, daily, 2y of 60m closes) → sync by date range, not bar index.
  const { registerChart, unregisterChart, registerSeries, applyRange } = usePairChartSync(stack ? stack[0].id : "pr-ratio", "__pairRatioCharts", stack ? "time" : "logical");
  // Values too: an A/B swap keeps the same dates and length.
  const dataFp = `${stack ? stack.map((c) => `${c.id}:${seriesFp(c.data)}`).join("|") : ""}#${seriesFp(ratioSeries)}`;
  const setIndicatorsMap = onChangeIndicatorsMap;
  const [indicatorChartId, setIndicatorChartId] = useState("pr-ratio");
  const [showIndicators, setShowIndicators] = useState(false);
  const [maximizedChart, setMaximizedChart] = useState<string | null>(null);
  // Per-chart D/W/M display frequency, lifted so the indicators panel sees it.
  const [chartFreqs, setChartFreqs] = useState<Record<string, PairChartFreq>>({});

  const panelCharts = [
    ...(stack ? stack.map((c) => ({ id: c.id, title: c.title })) : [{ id: "pr-ratio", title: "Ratio" }]),
    { id: "pr-z", title: "Z-Score" },
  ];
  const stackFreq = new Map((stack ?? []).map((c) => [c.id, c.freq ?? ("chart" as PairChartFreq)]));
  const chartProps = (id: string) => ({
    id,
    color: "#0ea5e9",
    height: 300,
    useFlexHeight: true,
    activeIndicators: indicatorsMap[id] || EMPTY_PR_INDICATORS,
    onMaximize: setMaximizedChart,
    isMaximized: maximizedChart === id,
    onRegisterChart: registerChart,
    onUnregisterChart: unregisterChart,
    onRegisterSeries: registerSeries,
    onChangeIndicators: (i: ActiveIndicators) => setIndicatorsMap((prev) => ({ ...prev, [id]: i })),
    freq: chartFreqs[id] ?? stackFreq.get(id) ?? initialFreq ?? ("chart" as PairChartFreq),
    onFreqChange: (f: PairChartFreq) => setChartFreqs((prev) => ({ ...prev, [id]: f })),
  });

  return (
    <div className="flex flex-1 min-h-0 overflow-hidden">
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-end gap-1">
          <PairRangeButtons applyRange={applyRange} dataFp={dataFp} storageKey={rangeStorageKey} className="mr-auto" />
          {legs && <PairLegSentiment a={legs.a} b={legs.b} />}
          <Button
            variant={showIndicators ? "default" : "outline"}
            size="sm"
            className="h-7 gap-1 text-xs"
            onClick={() => setShowIndicators((v) => !v)}
            data-testid="pair-ratios-indicators-toggle"
          >
            <TrendingUp className="w-3 h-3" /> Indicators
          </Button>
        </div>
        {stack ? stack.map((c) => (
          <div key={c.id} className="border border-border/30 rounded overflow-hidden flex flex-col" style={{ height: 380 }} data-testid={c.testid}>
            {c.caption && <div className="px-2 py-1 border-b border-border/30 text-[11px] flex flex-wrap items-center gap-x-3 gap-y-0.5 bg-card/40">{c.caption}</div>}
            <MiniChart data={c.data} title={c.title} refLines={ratioRefLines} {...chartProps(c.id)} />
          </div>
        )) : (
          <div className="border border-border/30 rounded overflow-hidden flex flex-col" style={{ height: 380 }}>
            <MiniChart data={ratioSeries} title={ratioTitle} refLines={ratioRefLines} {...chartProps("pr-ratio")} />
          </div>
        )}
        <div className="border border-border/30 rounded overflow-hidden flex flex-col" style={{ height: 380 }}>
          <MiniChart data={zScoreSeries} title={zScoreTitle} refLines={Z_REF_LINES} {...chartProps("pr-z")} />
        </div>
      </div>
      {showIndicators && (
        <IndicatorsPanel
          panes={panelCharts.map((c) => ({ id: c.id, label: c.title }))}
          indicatorsMap={indicatorsMap}
          activePaneId={indicatorChartId}
          onSelectPane={setIndicatorChartId}
          onChangeIndicators={(chartId, indicators) =>
            setIndicatorsMap((prev) => ({ ...prev, [chartId]: indicators }))
          }
          onApplyToAllPanes={(indicators) =>
            // Single atomic write; deep-clone per chart (see cloneIndicators).
            setIndicatorsMap((prev) => {
              const next = { ...prev };
              for (const c of panelCharts) next[c.id] = cloneIndicators(indicators);
              return next;
            })
          }
          onCopyIndicatorToPane={(defId, srcId, target) =>
            // Same semantics as ChartArea: merge ONE indicator's full
            // instance list into the target chart(s) atomically.
            setIndicatorsMap((prev) => {
              const src = getInstances(prev[srcId] || {}, defId);
              if (!src.length) return prev;
              const ids = target === "all" ? panelCharts.filter((c) => c.id !== srcId).map((c) => c.id) : [target];
              const next = { ...prev };
              for (const id of ids) {
                next[id] = setInstances(next[id] || {}, defId, JSON.parse(JSON.stringify(src)));
              }
              return next;
            })
          }
          onClose={() => setShowIndicators(false)}
          frequency={pairPanelFrequency(chartFreqs[indicatorChartId] ?? stackFreq.get(indicatorChartId) ?? initialFreq)}
          chipsOpts={{ regPrefix: true, haAsOverlay: true }}
          extraSections={
            <PairsHiddenSubPanes
              ind={indicatorsMap[indicatorChartId] || EMPTY_PR_INDICATORS}
              onChange={(i) => setIndicatorsMap((prev) => ({ ...prev, [indicatorChartId]: i }))}
            />
          }
        />
      )}
    </div>
  );
}
