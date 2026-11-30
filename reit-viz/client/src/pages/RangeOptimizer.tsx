// Reconstructed from recovered-bundle/RangeOptimizer-zhHihrAX.js on 2026-06-12
import { metricCoverageSymbols } from "@/lib/useMetricCoverage";
import { usePersistedExpanded } from "@/lib/usePersistedExpanded";
import { G } from "@/lib/columns/glossary";
import { optHeader, optFilterLabel } from "@/lib/optimizerColumns";
import { getHint } from "@/lib/hints/types";
import { useOptimizerRunAll } from "@/lib/optimizerRunSignal";
import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { useUniverse } from "@/lib/universeContext";
import { getTickers } from "@/lib/dataService";
import { getDates } from "@/lib/dataService";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { usePersistedState } from "@/lib/persistedState";
import { useBaskets } from "@/lib/basketContext";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { InputSeriesSelector } from "@/lib/inputSeriesSelector";
import { DEFAULT_INPUT_SELECTION } from "@/lib/inputSeriesSelector";
import { inputMetricOf, signalNote, metricHandoffSeries } from "@/lib/signalSeries";
import { MA_TYPES, computeMaByType, type MaType } from "@/lib/maEngine";
import { weeklyDownsample } from "@/lib/weeklyDownsample";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { useOptimizerClassFilter } from "@/lib/useOptimizerClassFilter";
import { topByMarketCap } from "@/lib/scopeListing";
import { RunSkipNote } from "@/components/RunSkipNote";
import { usePairComboPicker } from "@/lib/usePairComboPicker";
import { useFrequency } from "@/lib/useFrequency";
import { PresetBar } from "@/components/PresetBar";
import { useUniversePin } from "@/lib/universePin";
import { useBasketModePin } from "@/lib/basketModePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { BasketTickerPill } from "@/components/BasketTickerPill";
import { BasketPicker } from "@/components/BasketPicker";
import { Button } from "@/components/ui/button";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { Hinted, HintExplainer, hintTitle } from "@/components/Hinted";
import { RANGE_INLINE } from "@/lib/hints/rangeOptimizer"; // also registers the control-hint catalog
import { useColumnFilters, type ColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import {
  X,
  ChevronDown,
  ChevronRight,
  Pencil,
  Trash2,
  Plus,
  Download,
  Play,
  LineChart,
  Filter,
} from "lucide-react";
import { harsiCompute } from "@/lib/harsi";
import { sendConfigToCharts, toChartMaType, registryMaTypeParam, type HandoffIndicator, type HandoffFreq } from "@/lib/chartIndicatorHandoff";

import { computeHarsi, harsiIndicatorLabel, computeAllMAs, getMaLabel, weeklyDownsampleObj, isBasketTicker, computeRSI, computeROC, computeStoch, computeMaSlope, computePriceVsMa, computeMaSpread, HORIZON_OPTIONS, INDICATOR_KINDS, getFmtType, getIndicatorLabel, _idCounter, genId, DEFAULT_HARSI_OPTS, createIndicator, defaultIndicators, makeCache, computeIndicatorSeries, flattenFeatureMatrix, type IndicatorKind, type HarsiOpts, type Indicator, type RunMode, type BandPart, type Band, type RangeResult, type PoolExtras, type ProgressState, type MaCache, rangePoolItem, rangeWarmup } from "@/lib/rangeEngine";
import { AlertMeButton } from "@/components/AlertMeButton";
import { alertPresetKey } from "@/lib/alerts";


function fmtPct(v: number): string {
  return (v * 100).toFixed(2) + "%";
}
function fmtSigned(v: number): string {
  return (v >= 0 ? "+" : "") + (v * 100).toFixed(2) + "%";
}

// ─── Research → Charts hand-off (docs/screeners-optimizers-merge-plan.md §8.3)
// + firing filter on the band tables (§8.2 — Range has no Evaluate tab; the
// "Now" / "Last Hit" columns already carry the screen) ─────────────────────────

// Hover text for the per-band Plot button lives in lib/hints/rangeOptimizer.ts (RANGE_INLINE).

type FiringMode = "all" | "today" | "recent";
function firingPass(barsSince: number | null, mode: FiringMode, n: number): boolean {
  if (mode === "all") return true;
  if (barsSince == null) return false;
  return mode === "today" ? barsSince === 0 : barsSince <= Math.max(0, n);
}

/** Bars between `lastDate` and the last bar of the run (dates tail captured at run time). */
function barsSinceDate(datesTail: string[] | null | undefined, lastDate: string | undefined): number | null {
  if (!datesTail || !datesTail.length || !lastDate) return null;
  const idx = datesTail.lastIndexOf(lastDate);
  if (idx >= 0) return datesTail.length - 1 - idx;
  // Not in the tail: count bars after it (older than the tail → null).
  if (lastDate < datesTail[0]) return null;
  let n = 0;
  for (let i = datesTail.length - 1; i >= 0 && datesTail[i] > lastDate; i--) n++;
  return n;
}

function rangeHandoffFreq(frequency: string): HandoffFreq | undefined {
  // weekly_on_daily / monthly_on_daily build their features on the coarse bars too.
  return frequency.startsWith("weekly") ? "weekly" : frequency.startsWith("monthly") ? "monthly" : undefined;
}

/** One configured indicator series → what Charts can draw for it (HARSI has no renderer). */
function rangeHandoffIndicators(ind: Indicator, runFreq: HandoffFreq | undefined): HandoffIndicator[] {
  const out: HandoffIndicator[] = [];
  // A weekly / monthly-timeframe feature draws on those bars whatever the run's frequency.
  const freq: HandoffFreq | undefined = ind.timeframe === "weekly" ? "weekly" : ind.timeframe === "monthly" ? "monthly" : runFreq;
  const add = (i: HandoffIndicator) => out.push(freq ? { ...i, freq } : i);
  const ma = (type: string | undefined, period: number | undefined) => {
    if (period) add({ kind: "ma", maType: toChartMaType(type) ?? "sma", period });
  };
  switch (ind.kind) {
    case "rsi": add({ kind: "builtin", key: "rsi", params: { period: ind.period ?? 14 } }); break;
    case "roc": add({ kind: "builtin", key: "roc", params: { period: ind.period ?? 10 } }); break;
    case "stoch_k": case "stoch_d": case "stoch_kd":
      // computeStoch is the H/L fast stochastic → registry slow stoch with slowing 1 (built-in "stochastic" is close-only).
      add({ kind: "registry", id: "slowstoch", params: { kPeriod: ind.period ?? 14, dPeriod: ind.dPeriod ?? 3, slowing: 1 } });
      break;
    case "ma_slope":
      add({ kind: "registry", id: "maslope", params: { period: ind.period ?? 50, ...registryMaTypeParam(ind.maType ?? "EMA"), lookback: Math.min(30, ind.slopeLookback ?? 5) } });
      break;
    case "price_vs_ma":
      ma(ind.maType, ind.period ?? 50);
      add({ kind: "registry", id: "madist", params: { period: ind.period ?? 50, ...registryMaTypeParam(ind.maType ?? "SMA") } });
      break;
    case "ma_spread":
      ma(ind.fastMaType, ind.fastPeriod ?? 20);
      ma(ind.slowMaType, ind.slowPeriod ?? 50);
      break;
    default: break; // harsi_* — no chart renderer
  }
  return out;
}

/** Band parts only carry display strings — resolve each back to the run's feature by label prefix. */
function bandFeatures(band: Band, features: Indicator[] | null | undefined): Indicator[] {
  if (!features?.length) return [];
  const out: Indicator[] = [];
  for (const part of band.parts) {
    const f = features.find((ind) => part.display === ind.label || part.display.startsWith(ind.label + " "));
    if (f && !out.includes(f)) out.push(f);
  }
  return out;
}

/** What a run was made of, kept next to the persisted result so Plot works after a reload. */
interface RunMeta {
  ticker: string | null;
  frequency: string;
  datesTail: string[];
  features: Indicator[];
  /** Metric runs (M5): "Signal on {metric} · returns on price"; absent = price. */
  signalNote?: string | null;
  /** Metric the features ran on (Plot draws that series); absent = price. */
  metric?: string | null;
}

// ─── Worker creator ───────────────────────────────────────────────────────────
// The original hashed worker chunk was lost with the recovered bundle (the
// stale URL resolved to the SPA's index.html and the run hung forever) — the
// kernel now lives in src/workers/rangeSearch.worker.ts, bundled by Vite.
function createWorker(): Worker {
  return new Worker(new URL("../workers/rangeSearch.worker.ts", import.meta.url), {
    type: "module",
    name: "rangeSearch",
  });
}

// ─── Sub-components ───────────────────────────────────────────────────────────

// NumberField
function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  step,
  testId,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** data-testid for the input; doubles as the control-hint key (lib/hints/rangeOptimizer.ts). */
  testId?: string;
}) {
  const field = (
    <label className="flex items-center justify-between gap-2">
      <span className="text-[11px] font-mono text-muted-foreground">{label}</span>
      <input
        type="number"
        data-testid={testId}
        value={value}
        min={min}
        max={max}
        step={step ?? 1}
        onChange={(e) => {
          const raw = e.target.value;
          const parsed = step && step < 1 ? parseFloat(raw) : parseInt(raw, 10);
          if (!Number.isNaN(parsed)) onChange(parsed);
        }}
        className="text-xs font-mono bg-background border border-border rounded px-2 py-0.5 w-28 text-right"
      />
    </label>
  );
  return testId ? <Hinted id={testId}>{field}</Hinted> : field;
}

// SelectField
function SelectField({
  label,
  value,
  options,
  onChange,
  testId,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  /** data-testid for the select; doubles as the control-hint key. */
  testId?: string;
}) {
  const field = (
    <label className="flex items-center justify-between gap-2">
      <span className="text-[11px] font-mono text-muted-foreground">{label}</span>
      <select
        data-testid={testId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="text-xs font-mono bg-background border border-border rounded px-2 py-0.5 w-44"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
  return testId ? <Hinted id={testId}>{field}</Hinted> : field;
}

// CheckboxField
function CheckboxField({
  label,
  value,
  onChange,
  testId,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
  /** data-testid for the checkbox; doubles as the control-hint key. */
  testId?: string;
}) {
  const field = (
    <label className="flex items-center justify-between gap-2">
      <span className="text-[11px] font-mono text-muted-foreground">{label}</span>
      <input
        type="checkbox"
        data-testid={testId}
        checked={value}
        onChange={(e) => onChange(e.target.checked)}
        className="accent-primary"
      />
    </label>
  );
  return testId ? <Hinted id={testId}>{field}</Hinted> : field;
}

// MaOptsFields
function MaOptsFields({
  maType,
  opts,
  setOpt,
}: {
  maType: string;
  opts: Record<string, any>;
  setOpt: (key: string, val: any) => void;
}) {
  if (maType === "T3") {
    return (
      <>
        <NumberField
          label="T3 Volume Factor (0..1)"
          value={opts.t3VolumeFactor ?? 0.7}
          min={0}
          max={1}
          step={0.05}
          onChange={(v) => setOpt("t3VolumeFactor", v)}
          testId="range-ind-t3-vf"
        />
        <SelectField
          label="T3 Source"
          value={opts.t3Source ?? "close"}
          options={[
            { value: "close", label: "close" },
            { value: "hlc2_close", label: "(H+L+2C)/4 (Pine)" },
          ]}
          onChange={(v) => setOpt("t3Source", v)}
          testId="range-ind-t3-source"
        />
      </>
    );
  }
  if (maType === "ALMA") {
    return (
      <>
        <NumberField
          label="ALMA Offset (0..1)"
          value={opts.almaOffset ?? 0.85}
          min={0}
          max={1}
          step={0.05}
          onChange={(v) => setOpt("almaOffset", v)}
          testId="range-ind-alma-offset"
        />
        <NumberField
          label="ALMA Sigma"
          value={opts.almaSigma ?? 6}
          min={0.5}
          max={50}
          step={0.5}
          onChange={(v) => setOpt("almaSigma", v)}
          testId="range-ind-alma-sigma"
        />
      </>
    );
  }
  if (maType === "FRAMA") {
    return (
      <>
        <NumberField
          label="FRAMA FC"
          value={opts.framaFC ?? 1}
          min={1}
          max={500}
          onChange={(v) => setOpt("framaFC", v)}
          testId="range-ind-frama-fc"
        />
        <NumberField
          label="FRAMA SC"
          value={opts.framaSC ?? 198}
          min={1}
          max={1000}
          onChange={(v) => setOpt("framaSC", v)}
          testId="range-ind-frama-sc"
        />
      </>
    );
  }
  if (maType === "LSMA" || maType === "SLSMA") {
    return (
      <NumberField
        label={`${maType} Offset`}
        value={opts.lsmaOffset ?? 0}
        min={0}
        max={50}
        step={1}
        onChange={(v) => setOpt("lsmaOffset", v)}
        testId="range-ind-lsma-offset"
      />
    );
  }
  return null;
}

// HarsiFields
function HarsiFields({
  h,
  setH,
}: {
  h: HarsiOpts;
  setH: (key: string, val: any) => void;
}) {
  return (
    <>
      <div className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider mt-1">
        HARSI Candle
      </div>
      <NumberField
        label="Candle Length"
        value={h.candleLength ?? 14}
        min={2}
        max={200}
        onChange={(v) => setH("candleLength", v)}
        testId="range-ind-harsi-candle-len"
      />
      <NumberField
        label="Open Smoothing"
        value={h.candleSmoothing ?? 1}
        min={1}
        max={100}
        onChange={(v) => setH("candleSmoothing", v)}
        testId="range-ind-harsi-open-smooth"
      />
      <div className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider mt-1">
        RSI Plot
      </div>
      <NumberField
        label="RSI Length"
        value={h.rsiLength ?? 7}
        min={2}
        max={200}
        onChange={(v) => setH("rsiLength", v)}
        testId="range-ind-harsi-rsi-len"
      />
      <CheckboxField
        label="Smoothed Mode RSI"
        value={h.rsiSmoothed ?? true}
        onChange={(v) => setH("rsiSmoothed", v)}
        testId="range-ind-harsi-rsi-smoothed"
      />
      <div className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider mt-1">
        Stoch RSI
      </div>
      <NumberField
        label="Stoch Length"
        value={h.stochLength ?? 14}
        min={2}
        max={200}
        onChange={(v) => setH("stochLength", v)}
        testId="range-ind-harsi-stoch-len"
      />
      <NumberField
        label="Smoothing K"
        value={h.smoothK ?? 3}
        min={1}
        max={50}
        onChange={(v) => setH("smoothK", v)}
        testId="range-ind-harsi-smooth-k"
      />
      <NumberField
        label="Smoothing D"
        value={h.smoothD ?? 3}
        min={1}
        max={50}
        onChange={(v) => setH("smoothD", v)}
        testId="range-ind-harsi-smooth-d"
      />
      <NumberField
        label="Stoch Scaling %"
        value={h.stochFit ?? 80}
        min={1}
        max={100}
        onChange={(v) => setH("stochFit", v)}
        testId="range-ind-harsi-stoch-fit"
      />
    </>
  );
}

// IndicatorEditModal
function IndicatorEditModal({
  indicator,
  onClose,
  onSave,
}: {
  indicator: Indicator;
  onClose: () => void;
  onSave: (ind: Indicator) => void;
}) {
  const [draft, setDraft] = useState<Indicator>({ ...indicator });

  const previewLabel = getIndicatorLabel(draft);

  const setField = (key: string, val: any) =>
    setDraft((prev) => ({ ...prev, [key]: val }));
  const setMaOpt = (key: string, val: any) =>
    setDraft((prev) => ({ ...prev, maOpts: { ...prev.maOpts, [key]: val } }));
  const setFastMaOpt = (key: string, val: any) =>
    setDraft((prev) => ({ ...prev, fastMaOpts: { ...prev.fastMaOpts, [key]: val } }));
  const setSlowMaOpt = (key: string, val: any) =>
    setDraft((prev) => ({ ...prev, slowMaOpts: { ...prev.slowMaOpts, [key]: val } }));
  const setHarsiField = (key: string, val: any) =>
    setDraft((prev) => ({ ...prev, harsi: { ...prev.harsi, [key]: val } }));

  const kind = draft.kind;
  const isSingleMa = kind === "ma_slope" || kind === "price_vs_ma";
  const isSpread = kind === "ma_spread";
  const isStoch = kind === "stoch_k" || kind === "stoch_d" || kind === "stoch_kd";
  const isHarsi = kind.startsWith("harsi_");

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-card border border-border rounded shadow-lg w-full max-w-md max-h-[90vh] overflow-auto">
        <div className="flex items-center justify-between px-3 py-2 border-b border-border">
          <div>
            <div className="text-xs font-bold">Edit Indicator</div>
            <div className="text-[10px] font-mono text-muted-foreground">{previewLabel}</div>
          </div>
          <Hinted id="range-ind-close"><button
            type="button"
            data-testid="range-ind-close"
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="w-4 h-4" />
          </button></Hinted>
        </div>
        <div className="p-3 flex flex-col gap-2">
          <SelectField
            label="Timeframe"
            value={draft.timeframe ?? "run"}
            options={[
              { value: "run", label: "Run frequency" },
              { value: "weekly", label: "Weekly (completed weeks)" },
              { value: "monthly", label: "Monthly (completed months)" },
            ]}
            onChange={(v) => setField("timeframe", v === "weekly" || v === "monthly" ? v : undefined)}
            testId="range-ind-timeframe"
          />
          {(kind === "rsi" || kind === "roc") && (
            <NumberField
              label="Period"
              value={draft.period ?? (kind === "rsi" ? 14 : 10)}
              min={2}
              max={1000}
              onChange={(v) => setField("period", v)}
              testId="range-ind-period"
            />
          )}
          {isStoch && (
            <>
              <NumberField
                label="K Period (length)"
                value={draft.period ?? 14}
                min={2}
                max={1000}
                onChange={(v) => setField("period", v)}
                testId="range-ind-stoch-k"
              />
              <NumberField
                label="D Smoothing"
                value={draft.dPeriod ?? 3}
                min={1}
                max={50}
                onChange={(v) => setField("dPeriod", v)}
                testId="range-ind-stoch-d"
              />
            </>
          )}
          {isSingleMa && (
            <>
              <SelectField
                label="MA Family"
                value={draft.maType ?? "EMA"}
                options={MA_TYPES.map((t) => ({ value: t, label: t }))}
                onChange={(v) => setField("maType", v)}
                testId="range-ind-ma-type"
              />
              <NumberField
                label="MA Period"
                value={draft.period ?? 50}
                min={2}
                max={1000}
                onChange={(v) => setField("period", v)}
                testId="range-ind-ma-period"
              />
              {kind === "ma_slope" && (
                <NumberField
                  label="Slope Lookback (bars)"
                  value={draft.slopeLookback ?? 5}
                  min={1}
                  max={500}
                  onChange={(v) => setField("slopeLookback", v)}
                  testId="range-ind-slope-lookback"
                />
              )}
              <MaOptsFields
                maType={draft.maType ?? "EMA"}
                opts={draft.maOpts ?? {}}
                setOpt={setMaOpt}
              />
            </>
          )}
          {isSpread && (
            <>
              <div className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider mt-1">
                Fast MA
              </div>
              <SelectField
                label="Fast Family"
                value={draft.fastMaType ?? "EMA"}
                options={MA_TYPES.map((t) => ({ value: t, label: t }))}
                onChange={(v) => setField("fastMaType", v)}
                testId="range-ind-fast-type"
              />
              <NumberField
                label="Fast Period"
                value={draft.fastPeriod ?? 20}
                min={2}
                max={1000}
                onChange={(v) => setField("fastPeriod", v)}
                testId="range-ind-fast-period"
              />
              <MaOptsFields
                maType={draft.fastMaType ?? "EMA"}
                opts={draft.fastMaOpts ?? {}}
                setOpt={setFastMaOpt}
              />
              <div className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider mt-2">
                Slow MA
              </div>
              <SelectField
                label="Slow Family"
                value={draft.slowMaType ?? "EMA"}
                options={MA_TYPES.map((t) => ({ value: t, label: t }))}
                onChange={(v) => setField("slowMaType", v)}
                testId="range-ind-slow-type"
              />
              <NumberField
                label="Slow Period"
                value={draft.slowPeriod ?? 50}
                min={2}
                max={1000}
                onChange={(v) => setField("slowPeriod", v)}
                testId="range-ind-slow-period"
              />
              <MaOptsFields
                maType={draft.slowMaType ?? "EMA"}
                opts={draft.slowMaOpts ?? {}}
                setOpt={setSlowMaOpt}
              />
            </>
          )}
          {isHarsi && (
            <HarsiFields h={draft.harsi ?? {}} setH={setHarsiField} />
          )}
        </div>
        <div className="flex items-center justify-end gap-2 px-3 py-2 border-t border-border">
          <Hinted id="range-ind-cancel"><Button data-testid="range-ind-cancel" size="sm" variant="ghost" onClick={onClose} className="h-7 text-[11px]">
            Cancel
          </Button></Hinted>
          <Hinted id="range-ind-save"><Button
            data-testid="range-ind-save"
            size="sm"
            variant="default"
            onClick={() => onSave(draft)}
            className="h-7 text-[11px]"
          >
            Save
          </Button></Hinted>
        </div>
      </div>
    </div>
  );
}

// IndicatorPanel
function IndicatorPanel({
  indicators,
  selectedIds,
  groupedKinds,
  toggle,
  onAdd,
  onRemove,
  onEdit,
  disabled,
}: {
  indicators: Indicator[];
  selectedIds: Set<string>;
  groupedKinds: Record<string, { kind: IndicatorKind; group: string; label: string }[]>;
  toggle: (id: string) => void;
  onAdd: (kind: IndicatorKind) => void;
  onRemove: (id: string) => void;
  onEdit: (ind: Indicator) => void;
  disabled: boolean;
}) {
  const [expanded, setExpanded] = usePersistedExpanded<boolean>("range-indicators", true);
  const [addOpen, setAddOpen] = useState(false);
  const selectedCount = selectedIds.size;

  return (
    <div className="bg-card border border-border rounded">
      <Hinted id="range-ind-panel-toggle" side="top"><button
        type="button"
        data-testid="range-ind-panel-toggle"
        className="w-full flex items-center justify-between gap-2 px-2 py-1.5 hover:bg-accent/50 rounded-t"
        onClick={() => setExpanded((p) => !p)}
      >
        <div className="flex items-center gap-1.5">
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" />
          )}
          <span className="text-xs font-bold">Custom Indicators</span>
          <span className="text-[10px] font-mono text-muted-foreground">
            {selectedCount}/{indicators.length} selected
          </span>
        </div>
      </button></Hinted>
      {expanded && (
        <div className="p-2 flex flex-col gap-2 border-t border-border">
          <div className="flex flex-wrap gap-1.5">
            {indicators.length === 0 ? (
              <div className="text-[11px] font-mono text-muted-foreground px-1 py-2">
                No indicators. Click "Add Indicator" to build one.
              </div>
            ) : (
              indicators.map((ind) => {
                const isSelected = selectedIds.has(ind.id);
                return (
                  <div
                    key={ind.id}
                    className={`flex items-center gap-1 px-2 py-1 rounded border ${
                      isSelected
                        ? "bg-primary/10 border-primary/40 text-foreground"
                        : "bg-background border-border text-muted-foreground"
                    } ${disabled ? "opacity-60 pointer-events-none" : ""}`}
                  >
                    <Hinted id="range-ind-toggle"><input
                      type="checkbox"
                      data-testid={`range-ind-toggle-${ind.id}`}
                      checked={isSelected}
                      onChange={() => toggle(ind.id)}
                      className="accent-primary"
                    /></Hinted>
                    <span className="text-[11px] font-mono">{ind.label}</span>
                    <Hinted id="range-ind-edit"><button
                      type="button"
                      data-testid={`range-ind-edit-${ind.id}`}
                      onClick={() => onEdit(ind)}
                      className="ml-1 text-muted-foreground hover:text-foreground"
                    >
                      <Pencil className="w-3 h-3" />
                    </button></Hinted>
                    <Hinted id="range-ind-remove"><button
                      type="button"
                      data-testid={`range-ind-remove-${ind.id}`}
                      onClick={() => onRemove(ind.id)}
                      className="text-muted-foreground hover:text-red-700 dark:hover:text-red-400"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button></Hinted>
                  </div>
                );
              })
            )}
          </div>
          <div className="relative">
            <Hinted id="range-ind-add"><Button
              data-testid="range-ind-add"
              size="sm"
              variant="outline"
              onClick={() => setAddOpen((p) => !p)}
              disabled={disabled}
              className="h-7 text-[11px]"
            >
              <Plus className="w-3.5 h-3.5 mr-1" />
              Add Indicator
            </Button></Hinted>
            {addOpen && (
              <div className="absolute z-10 mt-1 left-0 bg-popover border border-border rounded shadow-lg min-w-[260px] py-1">
                {Object.entries(groupedKinds).map(([group, items]) => (
                  <div key={group} className="py-1">
                    <div className="px-2 py-0.5 text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      {group}
                    </div>
                    {items.map((item) => (
                      <Hinted key={item.kind} id="range-ind-kind" side="right"><button
                        type="button"
                        data-testid={`range-ind-kind-${item.kind}`}
                        onClick={() => {
                          onAdd(item.kind);
                          setAddOpen(false);
                        }}
                        className="w-full text-left px-2 py-1 text-[11px] font-mono hover:bg-accent"
                      >
                        {item.label}
                      </button></Hinted>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// BandTable
// ─── Column filters (header popovers) ────────────────────────────────────────
// Filter in DISPLAYED units: win/return/lift fractions are shown ×100 as %.

type BandRow = { band: Band; origIdx: number };
const pct100 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : v * 100);

/** Band-table filter columns. "Now" is the tickers list in pool mode (text), ● in single mode (bool). */
function bandColumns(currentTickersByIdx: Map<number, string[]> | undefined): FilterColumn<BandRow>[] {
  return [
    { key: "band", type: "text", label: "Band", get: (r) => r.band.parts.map((p) => p.display).join(" ") },
    { key: "hits", type: "num", label: "Bars in band", get: (r) => r.band.hits },
    { key: "winRate", type: "num", label: G.pctUp(), get: (r) => pct100(r.band.winRate) },
    { key: "meanReturn", type: "num", label: optFilterLabel("avg"), get: (r) => pct100(r.band.meanReturn) },
    { key: "medianReturn", type: "num", label: optFilterLabel("median"), get: (r) => pct100(r.band.medianReturn) },
    { key: "stdReturn", type: "num", label: optFilterLabel("std"), get: (r) => pct100(r.band.stdReturn) },
    { key: "lift", type: "num", label: "vs all bars (pp)", get: (r) => pct100(r.band.lift) },
    { key: "tStat", type: "num", label: "t-stat", get: (r) => r.band.tStat },
    { key: "oosHits", type: "num", label: "Test bars in band", get: (r) => r.band.oosHits ?? 0 },
    { key: "oosMean", type: "num", label: "Test avg fwd %", get: (r) => pct100(r.band.oosMean) },
    { key: "oosLift", type: "num", label: "Test vs all bars (pp)", get: (r) => pct100(r.band.oosLift) },
    { key: "oosWinRate", type: "num", label: "Test % up", get: (r) => pct100(r.band.oosWinRate) },
    { key: "lastDate", type: "date", label: "Last in band", get: (r) => r.band.lastDate ?? null },
    currentTickersByIdx
      ? { key: "now", type: "text", label: "In band now", get: (r) => (currentTickersByIdx.get(r.origIdx) ?? []).join(", ") || null }
      : { key: "now", type: "bool", label: "In band now", get: (r) => !!r.band.currentlyIn },
  ];
}

function BandTable({
  title,
  accent,
  bands,
  limit,
  setLimit,
  currentTickersByIdx,
  showOos,
  firingMode = "all",
  firingN = 5,
  datesTail,
  plotTicker,
  onPlot,
  cf,
  hz,
}: {
  cf: ColumnFilters<BandRow>;
  /** Forward-horizon label for the headers ("1M"). */
  hz?: string;
  title: string;
  accent: "green" | "red";
  bands: Band[];
  limit: number;
  setLimit: (v: number) => void;
  currentTickersByIdx?: Map<number, string[]>;
  showOos: boolean;
  firingMode?: FiringMode;
  firingN?: number;
  datesTail?: string[] | null;
  plotTicker?: string | null;
  onPlot?: (band: Band, origIdx: number) => void;
}) {
  const titleColor = accent === "green" ? "text-emerald-700 dark:text-emerald-500" : "text-red-700 dark:text-red-400";
  const side = accent === "green" ? "long" : "short"; // testid suffix (two tables on the page)
  const sort = useTableSort<{ band: Band; origIdx: number }>("", "desc", "desc", "rangeoptimizer-bands");
  // Bars since a band last fired: pool mode = 0 when any ticker sits in it now,
  // single = 0 when currentlyIn, else distance of lastDate from the run's last bar.
  const barsSinceOf = (band: Band, origIdx: number): number | null => {
    if (currentTickersByIdx) {
      if ((currentTickersByIdx.get(origIdx)?.length ?? 0) > 0) return 0;
    } else if (band.currentlyIn) return 0;
    return barsSinceDate(datesTail, band.lastDate);
  };
  const filteredCount = { hidden: 0 };
  // Page-level firing filter → column filters → header sort → "show top N".
  const baseRows: BandRow[] = bands
    .map((band, origIdx) => ({ band, origIdx }))
    .filter((row) => {
      const ok = firingPass(barsSinceOf(row.band, row.origIdx), firingMode, firingN);
      if (!ok) filteredCount.hidden++;
      return ok;
    });
  const cfRows = cf.apply(baseRows);
  const sortedBands = sort.apply(
    cfRows,
    (row, key) => {
      const b = row.band;
      switch (key) {
        case "band": return b.parts.map((p) => p.display).join(" ");
        case "hits": return b.hits;
        case "winRate": return b.winRate;
        case "meanReturn": return b.meanReturn;
        case "medianReturn": return b.medianReturn;
        case "stdReturn": return b.stdReturn;
        case "lift": return b.lift;
        case "tStat": return b.tStat;
        case "oosHits": return b.oosHits ?? null;
        case "oosMean": return b.oosMean ?? null;
        case "oosLift": return b.oosLift ?? null;
        case "oosWinRate": return b.oosWinRate ?? null;
        case "lastDate": return b.lastDate ?? null;
        case "now":
          return currentTickersByIdx
            ? (currentTickersByIdx.get(row.origIdx)?.length ?? 0)
            : (b.currentlyIn ? 1 : 0);
        default: return null;
      }
    },
  );
  const visible = sortedBands.slice(0, limit);

  return (
    <div className="bg-card border border-border rounded overflow-hidden">
      <div className="flex items-center gap-2 px-2 py-1.5 border-b border-border">
        <span className={`text-xs font-bold ${titleColor}`}>{title}</span>
        <span className="text-[10px] font-mono text-muted-foreground">
          {bands.length} qualifying band{bands.length === 1 ? "" : "s"}
          {filteredCount.hidden > 0 && (
            <span className="text-amber-400 dark:text-amber-400/80"> · {filteredCount.hidden} hidden by firing filter</span>
          )}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <span className="text-[10px] font-mono text-muted-foreground">show top</span>
          <Hinted id="range-band-limit"><select
            data-testid={`range-band-limit-${side}`}
            className="text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
            value={limit}
            onChange={(e) => setLimit(parseInt(e.target.value, 10))}
          >
            <option value={10}>10</option>
            <option value={25}>25</option>
            <option value={50}>50</option>
            <option value={100}>100</option>
            <option value={500}>500</option>
          </select></Hinted>
        </div>
      </div>
      <ColumnFilterBar cf={cf} shown={cfRows.length} total={baseRows.length} className="px-2 py-1 border-b border-border" />
      {baseRows.length === 0 ? (
        <div className="px-2 py-3 text-[11px] font-mono text-muted-foreground text-center">
          {filteredCount.hidden > 0
            ? `No bands match the firing filter (${filteredCount.hidden} hidden).`
            : "No bands met the filters. Try lowering Min Lift or Min Hits."}
        </div>
      ) : (
        <div data-scroll-table="" className="overflow-auto max-h-[70vh]">
          <table className="w-full text-[11px] font-mono">
            <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
              <tr>
                <th className="text-left px-2 py-1 font-bold" data-testid={`range-band-col-band-${side}`}><SortHeader label="Band" columnKey="band" sort={sort} hint={getHint("range-band-col-band")} hintId="range-band-col-band" filter={<ColumnFilterButton cf={cf} columnKey="band" rows={baseRows} />} /></th>
                <th className="text-right px-2 py-1 font-bold" data-testid={`range-band-col-hits-${side}`}><SortHeader label="Bars in band" columnKey="hits" sort={sort} hint={getHint("range-band-col-hits")} hintId="range-band-col-hits" filter={<ColumnFilterButton cf={cf} columnKey="hits" rows={baseRows} />} align="right" /></th>
                <th className="text-right px-2 py-1 font-bold" data-testid={`range-band-col-win-${side}`}><SortHeader label={G.pctUp(hz)} columnKey="winRate" sort={sort} hint={getHint("range-band-col-win")} hintId="range-band-col-win" filter={<ColumnFilterButton cf={cf} columnKey="winRate" rows={baseRows} />} align="right" /></th>
                <th className="text-right px-2 py-1 font-bold" data-testid={`range-band-col-mean-${side}`}><SortHeader label={optHeader("avg", { h: hz })} columnKey="meanReturn" sort={sort} hint={getHint("range-band-col-mean")} hintId="range-band-col-mean" filter={<ColumnFilterButton cf={cf} columnKey="meanReturn" rows={baseRows} />} align="right" /></th>
                <th className="text-right px-2 py-1 font-bold" data-testid={`range-band-col-median-${side}`}><SortHeader label={optHeader("median", { h: hz })} columnKey="medianReturn" sort={sort} hint={getHint("range-band-col-median")} hintId="range-band-col-median" filter={<ColumnFilterButton cf={cf} columnKey="medianReturn" rows={baseRows} />} align="right" /></th>
                <th className="text-right px-2 py-1 font-bold" data-testid={`range-band-col-std-${side}`}><SortHeader label={optHeader("std", { h: hz })} columnKey="stdReturn" sort={sort} hint={getHint("range-band-col-std")} hintId="range-band-col-std" filter={<ColumnFilterButton cf={cf} columnKey="stdReturn" rows={baseRows} />} align="right" /></th>
                <th className="text-right px-2 py-1 font-bold" data-testid={`range-band-col-lift-${side}`}><SortHeader label="vs all bars (pp)" columnKey="lift" sort={sort} hint={getHint("range-band-col-lift")} hintId="range-band-col-lift" filter={<ColumnFilterButton cf={cf} columnKey="lift" rows={baseRows} />} align="right" /></th>
                <th className="text-right px-2 py-1 font-bold" data-testid={`range-band-col-tstat-${side}`}><SortHeader label="t-stat" columnKey="tStat" sort={sort} hint={getHint("range-band-col-tstat")} hintId="range-band-col-tstat" filter={<ColumnFilterButton cf={cf} columnKey="tStat" rows={baseRows} />} align="right" /></th>
                {showOos && (
                  <>
                    <th className="text-right px-2 py-1 font-bold text-cyan-400 border-l border-border" data-testid={`range-band-col-oos-hits-${side}`}>
                      <SortHeader label="Test bars in band" columnKey="oosHits" sort={sort} hint={getHint("range-band-col-oos-hits")} hintId="range-band-col-oos-hits" filter={<ColumnFilterButton cf={cf} columnKey="oosHits" rows={baseRows} />} align="right" />
                    </th>
                    <th className="text-right px-2 py-1 font-bold text-cyan-400" data-testid={`range-band-col-oos-mean-${side}`}><SortHeader label={`Test avg fwd${hz ? ` ${hz}` : ""} %`} columnKey="oosMean" sort={sort} hint={getHint("range-band-col-oos-mean")} hintId="range-band-col-oos-mean" filter={<ColumnFilterButton cf={cf} columnKey="oosMean" rows={baseRows} />} align="right" /></th>
                    <th className="text-right px-2 py-1 font-bold text-cyan-400" data-testid={`range-band-col-oos-lift-${side}`}><SortHeader label="Test vs all bars (pp)" columnKey="oosLift" sort={sort} hint={getHint("range-band-col-oos-lift")} hintId="range-band-col-oos-lift" filter={<ColumnFilterButton cf={cf} columnKey="oosLift" rows={baseRows} />} align="right" /></th>
                    <th className="text-right px-2 py-1 font-bold text-cyan-400" data-testid={`range-band-col-oos-win-${side}`}><SortHeader label={`Test ${G.pctUp(hz)}`} columnKey="oosWinRate" sort={sort} hint={getHint("range-band-col-oos-win")} hintId="range-band-col-oos-win" filter={<ColumnFilterButton cf={cf} columnKey="oosWinRate" rows={baseRows} />} align="right" /></th>
                  </>
                )}
                <th className="text-right px-2 py-1 font-bold" data-testid={`range-band-col-last-hit-${side}`}><SortHeader label="Last in band" columnKey="lastDate" sort={sort} hint={getHint("range-band-col-last-hit")} hintId="range-band-col-last-hit" filter={<ColumnFilterButton cf={cf} columnKey="lastDate" rows={baseRows} />} align="right" /></th>
                <th className="text-left px-2 py-1 font-bold" data-testid={`range-band-col-now-${side}`}><SortHeader label="In band now" columnKey="now" sort={sort} hint={getHint("range-band-col-now")} hintId="range-band-col-now" filter={<ColumnFilterButton cf={cf} columnKey="now" rows={baseRows} />} /></th>
                {onPlot && <th className="text-right px-2 py-1 font-bold"><Hinted id="range-col-plot-this-band-s-indicators" hint="Plot this band's indicators on Charts" span><span>{optHeader("actions")}</span></Hinted></th>}
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && (
                <tr className="border-t border-border">
                  <td colSpan={20} className="px-2 py-2 text-muted-foreground">No rows match the column filters.</td>
                </tr>
              )}
              {visible.map(({ band, origIdx }) => {
                const tickers = currentTickersByIdx?.get(origIdx) ?? [];
                const hasPool = !!currentTickersByIdx;
                const plotTestId = plotTicker
                  ? (accent === "green" && origIdx === 0 ? `plot-on-charts-row-${plotTicker}` : `plot-on-charts-row-${plotTicker}-${accent === "green" ? "long" : "short"}-${origIdx}`)
                  : undefined;
                return (
                  <tr
                    key={origIdx}
                    className={`border-t border-border ${band.currentlyIn ? "bg-amber-500/10" : ""}`}
                    data-testid={`range-band-${accent === "green" ? "long" : "short"}-${origIdx}`}
                    data-now={tickers.join(",")}
                  >
                    <td className="px-2 py-1 max-w-[460px]">
                      <div className="flex flex-col gap-0.5">
                        {band.parts.map((part, pIdx) => (
                          <span key={pIdx} className="text-foreground">
                            {part.display}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-2 py-1 text-right">{band.hits.toLocaleString()}</td>
                    <td className="px-2 py-1 text-right">{(band.winRate * 100).toFixed(0)}%</td>
                    <td
                      className={`px-2 py-1 text-right font-bold ${
                        band.meanReturn > 0 ? "text-emerald-700 dark:text-emerald-500" : "text-red-700 dark:text-red-400"
                      }`}
                    >
                      {fmtSigned(band.meanReturn)}
                    </td>
                    <td className="px-2 py-1 text-right">{fmtSigned(band.medianReturn)}</td>
                    <td className="px-2 py-1 text-right text-muted-foreground">
                      {fmtPct(band.stdReturn)}
                    </td>
                    <td
                      className={`px-2 py-1 text-right font-bold ${
                        band.lift > 0 ? "text-emerald-700 dark:text-emerald-500" : "text-red-700 dark:text-red-400"
                      }`}
                    >
                      {fmtSigned(band.lift)}
                    </td>
                    <td className="px-2 py-1 text-right">{band.tStat.toFixed(2)}</td>
                    {showOos && (
                      <>
                        <td className="px-2 py-1 text-right border-l border-border">
                          {band.oosHits ?? 0}
                        </td>
                        <td
                          className={`px-2 py-1 text-right ${
                            (band.oosMean ?? 0) > 0
                              ? "text-emerald-400"
                              : (band.oosMean ?? 0) < 0
                              ? "text-red-400"
                              : "text-muted-foreground"
                          }`}
                        >
                          {band.oosMean !== undefined ? fmtSigned(band.oosMean) : "—"}
                        </td>
                        <td
                          className={`px-2 py-1 text-right font-bold ${
                            (band.oosLift ?? 0) > 0 && band.lift > 0
                              ? "text-emerald-400"
                              : (band.oosLift ?? 0) < 0 && band.lift < 0
                              ? "text-red-400"
                              : "text-amber-400"
                          }`}
                          title={
                            ((band.oosLift ?? 0) > 0 && band.lift > 0) ||
                            ((band.oosLift ?? 0) < 0 && band.lift < 0)
                              ? "Confirmed in OOS"
                              : "Sign flipped in OOS — weak edge"
                          }
                        >
                          {band.oosLift !== undefined ? fmtSigned(band.oosLift) : "—"}
                        </td>
                        <td className="px-2 py-1 text-right text-muted-foreground">
                          {band.oosWinRate !== undefined
                            ? `${(band.oosWinRate * 100).toFixed(0)}%`
                            : "—"}
                        </td>
                      </>
                    )}
                    <td className="px-2 py-1 text-right text-muted-foreground">
                      {band.lastDate ?? "—"}
                    </td>
                    <td className="px-2 py-1 text-left">
                      {hasPool ? (
                        tickers.length > 0 ? (
                          <span
                            className="text-amber-700 dark:text-amber-500 font-bold"
                            title={tickers.join(", ")}
                          >
                            {tickers.slice(0, 3).join(", ")}
                            {tickers.length > 3 ? ` +${tickers.length - 3}` : ""}
                          </span>
                        ) : (
                          <span className="text-muted-foreground dark:text-muted-foreground/85">·</span>
                        )
                      ) : band.currentlyIn ? (
                        <span className="text-amber-700 dark:text-amber-500 font-bold">●</span>
                      ) : (
                        <span className="text-muted-foreground dark:text-muted-foreground/85">·</span>
                      )}
                    </td>
                    {onPlot && (
                      <td className="px-2 py-1 text-right whitespace-nowrap">
                        <Hinted id="range-band-plot" hint={RANGE_INLINE.bandPlot}><button
                          type="button"
                          data-testid={plotTestId}
                          onClick={() => onPlot(band, origIdx)}
                          disabled={!plotTicker}
                          className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground disabled:opacity-40"
                        >
                          <LineChart className="w-3 h-3" /> Plot
                        </button></Hinted>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// LiveSignalsPanel
function LiveSignalsPanel({
  result,
  poolExtras,
}: {
  result: RangeResult;
  poolExtras: PoolExtras;
}) {
  const tickerScores = useMemo(() => {
    const map = new Map<string, { longs: number; shorts: number }>();
    for (const [, tickers] of poolExtras.longsByTicker) {
      for (const t of tickers) {
        const e = map.get(t) ?? { longs: 0, shorts: 0 };
        e.longs++;
        map.set(t, e);
      }
    }
    for (const [, tickers] of poolExtras.shortsByTicker) {
      for (const t of tickers) {
        const e = map.get(t) ?? { longs: 0, shorts: 0 };
        e.shorts++;
        map.set(t, e);
      }
    }
    return Array.from(map.entries()).sort((a, b) => {
      const da = a[1].longs - a[1].shorts;
      const db = b[1].longs - b[1].shorts;
      if (da !== db) return db - da;
      return b[1].longs + b[1].shorts - (a[1].longs + a[1].shorts);
    });
  }, [poolExtras]);

  const longLeaning = tickerScores.filter(([, v]) => v.longs > 0 && v.longs >= v.shorts);
  const shortLeaning = tickerScores.filter(([, v]) => v.shorts > 0 && v.shorts > v.longs);

  if (tickerScores.length === 0) {
    return (
      <div className="flex items-center gap-2 px-3 py-2 bg-card border border-border rounded text-[11px] font-mono text-muted-foreground">
        <span className="font-bold">Live Signals:</span>
        <span>No tickers currently sit in any qualifying band.</span>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5 px-3 py-2 bg-card border border-border rounded">
      <div className="flex items-center gap-2 text-[11px] font-mono">
        <span className="font-bold text-amber-400">Live Signals</span>
        <span className="text-muted-foreground">
          — tickers currently in qualifying bands ({longLeaning.length} long-leaning,{" "}
          {shortLeaning.length} short-leaning)
        </span>
      </div>
      {longLeaning.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-mono text-emerald-400 font-bold uppercase tracking-wider min-w-[44px]">
            Long
          </span>
          {longLeaning.map(([ticker, counts]) => (
            <span
              key={`L-${ticker}`}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/10 text-[10px] font-mono"
              title={`${counts.longs} long bands· ${counts.shorts} short bands`}
            >
              <span className="text-foreground font-bold">{ticker}</span>
              <span className="text-emerald-400">·{counts.longs}L</span>
              {counts.shorts > 0 && (
                <span className="text-red-400 dark:text-red-400/85">{counts.shorts}S</span>
              )}
            </span>
          ))}
        </div>
      )}
      {shortLeaning.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-mono text-red-400 font-bold uppercase tracking-wider min-w-[44px]">
            Short
          </span>
          {shortLeaning.map(([ticker, counts]) => (
            <span
              key={`S-${ticker}`}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-red-500/40 bg-red-500/10 text-[10px] font-mono"
              title={`${counts.shorts} short bands · ${counts.longs} long bands`}
            >
              <span className="text-foreground font-bold">{ticker}</span>
              <span className="text-red-400">·{counts.shorts}S</span>
              {counts.longs > 0 && (
                <span className="text-emerald-400 dark:text-emerald-400/80">{counts.longs}L</span>
              )}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// ResultPanel
function ResultPanel({
  result,
  mode,
  poolExtras,
  horizonDays,
  longLimit,
  shortLimit,
  setLongLimit,
  setShortLimit,
  tickerLabel,
  firingMode,
  setFiringMode,
  firingN,
  setFiringN,
  runMeta,
  onPlot,
  cfLong,
  cfShort,
}: {
  cfLong: ColumnFilters<BandRow>;
  cfShort: ColumnFilters<BandRow>;
  result: RangeResult;
  mode: RunMode;
  poolExtras: PoolExtras | null;
  horizonDays: number;
  longLimit: number;
  shortLimit: number;
  setLongLimit: (v: number) => void;
  setShortLimit: (v: number) => void;
  tickerLabel: string;
  firingMode: FiringMode;
  setFiringMode: (m: FiringMode) => void;
  firingN: number;
  setFiringN: (n: number) => void;
  runMeta: RunMeta | null;
  onPlot: (band: Band, side: "long" | "short") => void;
}) {
  const horizonLabel = HORIZON_OPTIONS.find((h) => h.days === horizonDays)?.label ?? `${horizonDays}d`;
  const hasWalkForward = !!result.walkForward;
  const plotTicker = runMeta?.ticker ?? null;

  const handleExportCsv = useCallback(() => {
    const headers = [
      "Side",
      "Band",
      "Hits",
      "Win%",
      "MeanRet",
      "Med",
      "Std",
      "Lift",
      "tStat",
      "LastHit",
      "CurrentlyIn",
    ];
    if (hasWalkForward) headers.push("OOS_Hits", "OOS_Mean", "OOS_Lift", "OOS_Win%");
    if (mode === "pool") headers.push("Tickers_Now");

    const rows: (string | number)[][] = [headers];
    const appendBand = (band: Band, side: string, idx: number) => {
      const bandStr = band.parts.map((p) => p.display).join(" & ");
      const row: (string | number)[] = [
        side,
        bandStr,
        band.hits,
        (band.winRate * 100).toFixed(2),
        (band.meanReturn * 100).toFixed(3),
        (band.medianReturn * 100).toFixed(3),
        (band.stdReturn * 100).toFixed(3),
        (band.lift * 100).toFixed(3),
        band.tStat.toFixed(3),
        band.lastDate ?? "",
        band.currentlyIn ? "Y" : "",
      ];
      if (hasWalkForward) {
        row.push(
          band.oosHits ?? 0,
          band.oosMean !== undefined ? (band.oosMean * 100).toFixed(3) : "",
          band.oosLift !== undefined ? (band.oosLift * 100).toFixed(3) : "",
          band.oosWinRate !== undefined ? (band.oosWinRate * 100).toFixed(2) : ""
        );
      }
      if (mode === "pool" && poolExtras) {
        const tickers =
          side === "Long"
            ? poolExtras.longsByTicker.get(idx) ?? []
            : poolExtras.shortsByTicker.get(idx) ?? [];
        row.push(tickers.join(";"));
      }
      rows.push(row);
    };

    // Export the rows that pass the column filters.
    cfLong.apply(result.longs.map((band, origIdx) => ({ band, origIdx }))).forEach((r) => appendBand(r.band, "Long", r.origIdx));
    cfShort.apply(result.shorts.map((band, origIdx) => ({ band, origIdx }))).forEach((r) => appendBand(r.band, "Short", r.origIdx));

    const csv = rows
      .map((row) =>
        row
          .map((cell) => {
            const s = String(cell);
            return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
          })
          .join(",")
      )
      .join("\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const today = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `range-opt-${tickerLabel || "results"}-${horizonLabel}-${today}.csv`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 0);
  }, [result, hasWalkForward, mode, poolExtras, tickerLabel, horizonLabel, cfLong.apply, cfShort.apply]);

  return (
    <div className="flex flex-col gap-3">
      {/* Summary bar */}
      <div className="flex items-center gap-3 px-2 py-1.5 bg-card border border-border rounded flex-wrap">
        <span className="text-[11px] font-mono text-muted-foreground">
          Baseline ({horizonLabel}):
        </span>
        <span className="text-[11px] font-mono font-bold">
          μ {fmtPct(result.baselineMean)} · σ {fmtPct(result.baselineStd)} · n{" "}
          {result.baselineN.toLocaleString()}
        </span>
        {hasWalkForward && result.oosBaselineMean !== undefined && result.oosBaselineN !== undefined && (
          <span className="text-[11px] font-mono text-cyan-400">
            OOS: μ {fmtPct(result.oosBaselineMean)} · n {result.oosBaselineN.toLocaleString()}
          </span>
        )}
        <span className="text-[10px] font-mono text-muted-foreground">
          {result.totalBuckets.toLocaleString()} buckets ·{" "}
          {mode === "pool" ? "pool / cross-sectional" : "single ticker"}
          {hasWalkForward && " · walk-forward"}
        </span>
        {/* Firing filter (§8.2) — Range's "Now" / "Last Hit" columns are the screen */}
        <span className="flex items-center gap-1 text-[10px] font-mono ml-auto" data-testid="range-firing-filter">
          <Filter className="w-3 h-3 text-muted-foreground" />
          <span className="text-muted-foreground uppercase tracking-wider">Firing now</span>
          <Hinted id="range-firing-filter"><select
            data-testid="eval-firing-filter"
            value={firingMode}
            onChange={(e) => setFiringMode(e.target.value as FiringMode)}
            className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5"
          >
            <option value="all">All</option>
            <option value="today">Fires today (Now)</option>
            <option value="recent">Fired within N bars</option>
          </select></Hinted>
          {firingMode === "recent" && (
            <Hinted id="range-firing-filter" hint={RANGE_INLINE.firingN}><input
              data-testid="eval-firing-n"
              type="number"
              min={0}
              max={500}
              value={firingN}
              onChange={(e) => setFiringN(Math.max(0, parseInt(e.target.value, 10) || 0))}
              className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5 w-14"
            /></Hinted>
          )}
        </span>
        <Hinted id="range-export-csv"><Button
          data-testid="range-export-csv"
          size="sm"
          variant="outline"
          onClick={handleExportCsv}
          disabled={result.longs.length === 0 && result.shorts.length === 0}
          className="h-7 text-[11px]"
        >
          <Download className="w-3.5 h-3.5 mr-1" />
          Export CSV
        </Button></Hinted>
      </div>
      {runMeta?.signalNote && (
        <div data-testid="range-signal-note" className="text-[10px] font-mono text-amber-300">{runMeta.signalNote}</div>
      )}
      {/* Live signals for pool mode */}
      {mode === "pool" && poolExtras && (
        <LiveSignalsPanel result={result} poolExtras={poolExtras} />
      )}
      {/* Long bands */}
      <BandTable
        title="Long Bands"
        accent="green"
        bands={result.longs}
        limit={longLimit}
        setLimit={setLongLimit}
        currentTickersByIdx={poolExtras?.longsByTicker}
        showOos={hasWalkForward}
        firingMode={firingMode}
        firingN={firingN}
        datesTail={runMeta?.datesTail}
        plotTicker={plotTicker}
        onPlot={mode === "single" ? (band) => onPlot(band, "long") : undefined}
        cf={cfLong}
        hz={horizonLabel}
      />
      {/* Short bands */}
      <BandTable
        title="Short Bands"
        accent="red"
        bands={result.shorts}
        limit={shortLimit}
        setLimit={setShortLimit}
        currentTickersByIdx={poolExtras?.shortsByTicker}
        showOos={hasWalkForward}
        firingMode={firingMode}
        firingN={firingN}
        datesTail={runMeta?.datesTail}
        plotTicker={plotTicker}
        onPlot={mode === "single" ? (band) => onPlot(band, "short") : undefined}
        cf={cfShort}
        hz={horizonLabel}
      />
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────
export default function RangeOptimizer() {
  const { universeTickers } = useUniverse();
  const [allTickers, setAllTickers] = useState<any[]>([]);

  useEffect(() => {
    getTickers().then((tickers) => {
      setAllTickers(tickers);
      if (tickers.length > 0) {
        setSelectedTicker((prev) => prev || tickers[0].ticker);
        setPairTickerB((prev) => prev || (tickers[1]?.ticker ?? tickers[0].ticker));
      }
    });
  }, []);

  const filteredByUniverse = useMemo(
    () => (universeTickers ? allTickers.filter((t) => universeTickers.has(t.ticker)) : allTickers),
    [allTickers, universeTickers]
  );

  // Mode
  const [mode, setMode] = useState<RunMode>("single");

  // Class filter (pool mode)
  const classFilter = useOptimizerClassFilter(filteredByUniverse, mode === "pool", "range-clf");
  const universePin = useUniversePin(); // template saved-list pin (lib/universePin)
  // Template saved-list pin: exact mode runs the saved names, taken from the
  // broadest pool so names that have since left the filter come back.
  const pinPool = useMemo(() => {
    const seen = new Set(allTickers.map((t: any) => t.ticker));
    return [...allTickers, ...classFilter.filteredTickers.filter((t: any) => !seen.has(t.ticker))];
  }, [allTickers, classFilter.filteredTickers]);
  const pinnedUniverse = useMemo(
    () => (universePin.exact && mode === "pool" ? universePin.pick(pinPool, (t: any) => t.ticker) : classFilter.filteredTickers),
    [universePin.exact, universePin.pick, pinPool, classFilter.filteredTickers, mode],
  );
  const pinLiveTickers = useMemo(() => classFilter.filteredTickers.map((t: any) => t.ticker), [classFilter.filteredTickers]);
  const pinPoolTickers = useMemo(() => pinPool.map((t: any) => t.ticker), [pinPool]);
  const poolTickers = pinnedUniverse;

  // Pair combo
  const pairCombo = usePairComboPicker(
    filteredByUniverse.map((t) => t.ticker),
    mode === "pairCombo",
    "range-pc"
  );

  // Ticker selectors
  const [selectedTicker, setSelectedTicker] = useState("");
  const [pairTickerA, setPairTickerA] = useState("");
  const [pairTickerB, setPairTickerB] = useState("");
  const [basketTickers, setBasketTickers] = useState<string[]>([]);
  /** Saved basket the list was loaded from ("" = hand-built); presets re-read it in live mode. */
  const [basketSourceId, setBasketSourceId] = useState("");
  // Basket mode: a preset's saved list vs the linked basket's current members (lib/basketModePin).
  const basketPin = useBasketModePin({ active: mode === "basket", pin: universePin, basketTickers, setBasketTickers, sourceId: basketSourceId });
  const [basketMode, setBasketMode] = usePersistedState<"stocks" | "combined">(
    "range-basket-mode",
    "stocks"
  );

  const { baskets } = useBaskets() as any;

  // Indicators
  const [indicators, setIndicators] = useState<Indicator[]>(() => defaultIndicators());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set(defaultIndicators().map((i) => i.id)));

  useEffect(() => {
    setSelectedIds(new Set(indicators.map((i) => i.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Search params
  const [comboSize, setComboSize] = useState(2);
  const [bins, setBins] = useState(5);
  const [horizonDays, setHorizonDays] = useState(21);
  const [minHits, setMinHits] = useState(30);
  const [minLiftPct, setMinLiftPct] = useState(1.5);
  // Optional user setting; empty means every name in the pool.
  const [maxPoolTickers, setMaxPoolTickers] = useState<number | null>(null);
  const runPoolTickers = useMemo(() => {
    if (maxPoolTickers == null) return poolTickers;
    return classFilter.isGlobal ? topByMarketCap(poolTickers, maxPoolTickers) : poolTickers.slice(0, maxPoolTickers);
  }, [poolTickers, maxPoolTickers, classFilter.isGlobal]);
  const [poolDone, setPoolDone] = useState<{ ticker: string }[]>([]);
  const [walkForwardEnabled, setWalkForwardEnabled] = useState(false);
  const [trainPct, setTrainPct] = useState(70);

  // Frequency
  const [isRunning, setIsRunning] = useState(false);
  const { frequency, setFrequency, frequencyUI } = useFrequency("range", "daily", isRunning,
    // The range search has no W/D or M/D path (it builds features on the bars
    // it searches) — offer only D/W/M so a run matches the picker.
    ["daily", "weekly", "monthly"]);
  const freqMode = frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";

  // Progress
  const [progress, setProgress] = useState<ProgressState>({
    current: 0,
    total: 0,
    stage: "",
    fetched: 0,
    fetchTotal: 0,
  });

  // Persisted input selection
  const [inputSelection, setInputSelection] = usePersistedState<any>(
    "range-input-selection",
    DEFAULT_INPUT_SELECTION
  );

  // Persisted result
  const [result, setResult] = usePersistedState<RangeResult | null>("range:result", null);

  // Transient state
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [poolExtras, setPoolExtras] = useState<PoolExtras | null>(null);
  const [longLimit, setLongLimit] = useState(25);
  const [shortLimit, setShortLimit] = useState(25);
  const [editingIndicator, setEditingIndicator] = useState<Indicator | null>(null);

  // Firing filter (§8.2) + what the persisted result was run on (§8.3 Plot
  // needs the ticker, the frequency, the run's dates tail and its features —
  // band parts only carry display strings).
  const [firingMode, setFiringMode] = usePersistedState<FiringMode>("range:firing-mode", "all");
  const [firingN, setFiringN] = usePersistedState<number>("range:firing-n", 5);
  const [runMeta, setRunMeta] = usePersistedState<RunMeta | null>("range:runMeta", null);
  const pendingRunMetaRef = useRef<RunMeta | null>(null);
  const captureRunMeta = (ticker: string | null, dates: string[]) => {
    const metricRun = mode === "single" || mode === "pool" || (mode === "basket" && basketMode === "stocks") ? inputMetricOf(inputSelection) : null;
    pendingRunMetaRef.current = {
      ticker: ticker && !isBasketTicker(ticker) ? ticker : null,
      frequency,
      datesTail: (dates ?? []).slice(-600),
      features: activeIndicators.map((i) => ({ ...i })),
      ...(metricRun ? { signalNote: signalNote(inputSelection), metric: metricRun } : {}),
    };
  };

  const handlePlotBand = useCallback((band: Band, side: "long" | "short") => {
    const meta = runMeta;
    if (!meta?.ticker) return;
    const freq = rangeHandoffFreq(meta.frequency);
    const indicators: HandoffIndicator[] = [];
    const seen = new Set<string>();
    for (const feat of bandFeatures(band, meta.features)) {
      for (const ind of rangeHandoffIndicators(feat, freq)) {
        const k = JSON.stringify(ind);
        if (!seen.has(k)) { seen.add(k); indicators.push(ind); }
      }
    }
    const label = `${side === "long" ? "Long" : "Short"} band: ${band.parts.map((p) => p.display).join(" & ")}`;
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection),
      ticker: meta.ticker,
      // Metric run: the features were computed on the metric — plot that series.
      ...(meta.metric ? { series: metricHandoffSeries({ kind: "workbook", metric: meta.metric }) } : {}),
      label,
      source: "research:range",
      indicators,
      // Bands carry only their last hit date — that is the one dated entry we have.
      signals: band.lastDate ? [{ date: band.lastDate, direction: side === "long" ? "up" : "down", label: `${label} — last hit` }] : undefined,
    });
  }, [runMeta, inputSelection]);

  // Worker
  const workerRef = useRef<Worker | null>(null);
  const runIdRef = useRef(0);
  // Metric switch (M5): a run started on another input series must not land its result.
  const inputTokenRef = useRef(0);
  const runStartTokenRef = useRef(0);
  const onInputSelection = (next: any) => {
    if (inputMetricOf(next) !== inputMetricOf(inputSelection)) {
      inputTokenRef.current++;
      setResult(null);
      setRunMeta(null);
      setPoolExtras(null);
    }
    setInputSelection(next);
  };

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  const getWorker = () => {
    if (!workerRef.current) workerRef.current = createWorker();
    return workerRef.current;
  };

  // Column filters for the long / short band tables (owned here so presets/workspace carry them).
  const longBandColumns = useMemo(() => bandColumns(poolExtras?.longsByTicker), [poolExtras]);
  const shortBandColumns = useMemo(() => bandColumns(poolExtras?.shortsByTicker), [poolExtras]);
  const cfLongBands = useColumnFilters(longBandColumns, { persistKey: "range-opt-long-bands" });
  const cfShortBands = useColumnFilters(shortBandColumns, { persistKey: "range-opt-short-bands" });

  // Workspace tab
  const captureInputs = useCallback(
    () => ({
      mode,
      selectedTicker,
      pairTickerA,
      pairTickerB,
      basketTickers,
      basketSourceId,
      basketMode,
      indicators,
      selectedIds: Array.from(selectedIds),
      comboSize,
      bins,
      horizonDays,
      minHits,
      minLiftPct,
      maxPoolTickers,
      walkForwardEnabled,
      trainPct,
      frequency,
      pairCombo: pairCombo.serialize(),
      inputSelection,
      colFiltersLong: cfLongBands.filters,
      colFiltersShort: cfShortBands.filters,
      universePin: universePin.serialize(),
    }),
    [
      mode,
      selectedTicker,
      pairTickerA,
      pairTickerB,
      basketTickers,
      basketSourceId,
      basketMode,
      indicators,
      selectedIds,
      comboSize,
      bins,
      horizonDays,
      minHits,
      minLiftPct,
      maxPoolTickers,
      walkForwardEnabled,
      trainPct,
      frequency,
      pairCombo,
      inputSelection,
      cfLongBands.filters,
      cfShortBands.filters,
      universePin.serialize,
    ]
  );

  const applyInputs = useCallback(
    (saved: any) => {
      if (!saved) return;
      if (
        saved.mode === "single" ||
        saved.mode === "pool" ||
        saved.mode === "pair" ||
        saved.mode === "pairCombo" ||
        saved.mode === "basket"
      ) {
        setMode(saved.mode);
      }
      if (saved.pairCombo) pairCombo.hydrate(saved.pairCombo);
      if (typeof saved.pairTickerA === "string") setPairTickerA(saved.pairTickerA);
      if (typeof saved.pairTickerB === "string") setPairTickerB(saved.pairTickerB);
      if (Array.isArray(saved.basketTickers)) {
        setBasketTickers(saved.basketTickers.filter((t: any) => typeof t === "string"));
      }
      if (typeof saved.basketSourceId === "string") setBasketSourceId(saved.basketSourceId);
      if (saved.basketMode === "stocks" || saved.basketMode === "combined") {
        setBasketMode(saved.basketMode);
      }
      if (saved.selectedTicker) setSelectedTicker(saved.selectedTicker);
      if (Array.isArray(saved.indicators) && saved.indicators.length > 0) {
        const restored = saved.indicators.map((p: any) => {
          const base = createIndicator(p.kind, p);
          return { ...base, ...p, label: getIndicatorLabel({ ...base, ...p }), id: p.id ?? genId() };
        });
        setIndicators(restored);
      }
      if (Array.isArray(saved.selectedIds)) setSelectedIds(new Set(saved.selectedIds));
      if (saved.comboSize === 2 || saved.comboSize === 3) setComboSize(saved.comboSize);
      if (typeof saved.bins === "number") setBins(saved.bins);
      if (typeof saved.horizonDays === "number") setHorizonDays(saved.horizonDays);
      if (typeof saved.minHits === "number") setMinHits(saved.minHits);
      if (typeof saved.minLiftPct === "number") setMinLiftPct(saved.minLiftPct);
      // 40 was the old page limit, not a choice, so old saves run the whole pool.
      if (typeof saved.maxPoolTickers === "number") setMaxPoolTickers(saved.maxPoolTickers === 40 ? null : saved.maxPoolTickers);
      else if (saved.maxPoolTickers === null) setMaxPoolTickers(null);
      if (typeof saved.walkForwardEnabled === "boolean") setWalkForwardEnabled(saved.walkForwardEnabled);
      if (typeof saved.trainPct === "number") setTrainPct(saved.trainPct);
      if (
        saved.frequency === "daily" ||
        saved.frequency === "weekly" ||
        saved.frequency === "monthly" ||
        saved.frequency === "weekly_on_daily" || saved.frequency === "monthly_on_daily"
      ) {
        setFrequency(saved.frequency);
      } else if (saved.timeframe === "weekly") {
        setFrequency("weekly");
      }
      if (saved.inputSelection && typeof saved.inputSelection === "object") {
        const sel = saved.inputSelection;
        if (sel.kind === "close") {
          setInputSelection({ kind: "close" });
        } else if (sel.kind === "workbook" && typeof sel.metric === "string") {
          setInputSelection({ kind: "workbook", metric: sel.metric });
        }
      }
      if (saved.colFiltersLong !== undefined) cfLongBands.setAll(saved.colFiltersLong);
      if (saved.colFiltersShort !== undefined) cfShortBands.setAll(saved.colFiltersShort);
      if ("universePin" in saved) universePin.hydrate(saved.universePin);
    },
    [setFrequency, setInputSelection, setBasketMode, pairCombo, cfLongBands.setAll, cfShortBands.setAll, universePin.hydrate]
  );

  useWorkspaceTab("range-optimizer", captureInputs, applyInputs);

  // Active indicators (selected only)
  const activeIndicators = useMemo(
    () => indicators.filter((i) => selectedIds.has(i.id)),
    [indicators, selectedIds]
  );

  // Grouped kinds for dropdown
  const groupedKinds = useMemo(() => {
    const map: Record<string, typeof INDICATOR_KINDS> = {};
    for (const item of INDICATOR_KINDS) {
      if (!map[item.group]) map[item.group] = [];
      map[item.group].push(item);
    }
    return map;
  }, []);

  // Combo count preview
  const comboCount = useMemo(() => {
    const n = activeIndicators.length;
    const k = comboSize;
    if (n < k) return 0;
    let num = 1, den = 1;
    for (let i = 0; i < k; i++) { num *= n - i; den *= i + 1; }
    return Math.round(num / den);
  }, [activeIndicators.length, comboSize]);

  // Indicator CRUD
  const toggleIndicator = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const addIndicator = (kind: IndicatorKind) => {
    const ind = createIndicator(kind);
    setIndicators((prev) => [...prev, ind]);
    setSelectedIds((prev) => new Set([...prev, ind.id]));
    setEditingIndicator(ind);
  };

  const removeIndicator = (id: string) => {
    setIndicators((prev) => prev.filter((i) => i.id !== id));
    setSelectedIds((prev) => { const next = new Set(prev); next.delete(id); return next; });
  };

  const saveIndicator = (updated: Indicator) => {
    const withLabel = {
      ...updated,
      label: getIndicatorLabel(updated),
      fmt: updated.fmt ?? getFmtType(updated.kind),
    };
    setIndicators((prev) => prev.map((i) => (i.id === withLabel.id ? withLabel : i)));
  };

  // Worker dispatch
  const dispatchWorker = (payload: any, transfers: ArrayBuffer[]): Promise<void> => {
    return new Promise((resolve, reject) => {
      const worker = getWorker();
      const id = ++runIdRef.current;
      const onMsg = (e: MessageEvent) => {
        const data = e.data;
        if (!data || data.id !== id) return;
        if (data.type === "progress") {
          setProgress((p) => ({ ...p, current: data.done, total: data.total, stage: "search" }));
        } else if (data.type === "result") {
          worker.removeEventListener("message", onMsg);
          if (runStartTokenRef.current !== inputTokenRef.current) { resolve(); return; } // input switched: drop
          setResult(data.result);
          setRunMeta(pendingRunMetaRef.current);
          if (data.result.longsByTicker || data.result.shortsByTicker) {
            setPoolExtras({
              longsByTicker: new Map(data.result.longsByTicker ?? []),
              shortsByTicker: new Map(data.result.shortsByTicker ?? []),
            });
          } else {
            setPoolExtras(null);
          }
          resolve();
        } else if (data.type === "error") {
          worker.removeEventListener("message", onMsg);
          reject(new Error(data.error));
        }
      };
      worker.addEventListener("message", onMsg);
      const msg = { type: "run", id, payload };
      try {
        worker.postMessage(msg, transfers);
      } catch {
        worker.postMessage(msg);
      }
    });
  };

  // Run handlers
  const runSingle = async () => {
    if (!selectedTicker) {
      setErrorMsg("Select a ticker.");
      return;
    }
    if (inputMetricOf(inputSelection)) {
      // Features on the metric, forward returns on price (docs/metric-expansion-plan.md M5).
      const item = await rangePoolItem(selectedTicker, { inputSelection, freqMode, activeIndicators });
      if (!item) throw new Error(`No ${inputMetricOf(inputSelection)} history for ${selectedTicker} (need ≥${rangeWarmup(freqMode)} ${freqMode} bars).`);
      setProgress({ current: 0, total: 0, stage: "compute", fetched: 1, fetchTotal: 1 });
      captureRunMeta(selectedTicker, item.dates);
      await dispatchWorker({
        mode: "single", features: activeIndicators, horizonDays, bins, comboSize, minHits, minLift: minLiftPct / 100,
        warmupBars: rangeWarmup(freqMode),
        walkForward: walkForwardEnabled ? { enabled: true, trainPct: trainPct / 100 } : undefined,
        single: { closes: item.closes, dates: item.dates, featureSeriesFlat: item.featureSeriesFlat, featureSeriesLen: item.featureSeriesLen },
      }, [item.featureSeriesFlat.buffer]);
      return;
    }
    const raw = withPriceVariant(await (fetchTickerOHLCV as any)(selectedTicker), priceVariantOf(inputSelection));
    if (!raw) throw new Error(`No Yahoo data for ${selectedTicker}.`);

    const n = raw.adjCloses.length;
    const adjHighs = new Array(n);
    const adjLows = new Array(n);
    for (let i = 0; i < n; i++) {
      const c = raw.closes[i];
      const ac = raw.adjCloses[i];
      const ratio = Number.isFinite(c) && c > 0 && Number.isFinite(ac) ? ac / c : 1;
      adjHighs[i] = raw.highs[i] * ratio;
      adjLows[i] = raw.lows[i] * ratio;
    }

    const ds = weeklyDownsampleObj(
      {
        dates: raw.dates,
        opens: raw.opens,
        highs: adjHighs,
        lows: adjLows,
        closes: raw.adjCloses,
        adjCloses: raw.adjCloses,
        volumes: raw.volumes,
      },
      freqMode
    );

    const warmup = freqMode === "weekly" ? 52 : freqMode === "monthly" ? 24 : 252;
    if (ds.adjCloses.length < warmup) {
      throw new Error(`Insufficient history for ${selectedTicker} (need ≥${warmup} ${freqMode} bars).`);
    }

    setProgress({ current: 0, total: 0, stage: "compute", fetched: 1, fetchTotal: 1 });

    const cache = makeCache();
    const seriesList = activeIndicators.map((ind) =>
      computeIndicatorSeries(ind, ds.adjCloses, ds.highs, ds.lows, cache, ds.dates)
    );
    const flat = flattenFeatureMatrix(seriesList, ds.adjCloses.length);

    const payload = {
      mode: "single",
      features: activeIndicators,
      horizonDays,
      bins,
      comboSize,
      minHits,
      minLift: minLiftPct / 100,
      warmupBars: warmup,
      walkForward: walkForwardEnabled ? { enabled: true, trainPct: trainPct / 100 } : undefined,
      single: {
        closes: ds.adjCloses,
        dates: ds.dates,
        featureSeriesFlat: flat,
        featureSeriesLen: ds.adjCloses.length,
      },
    };
    captureRunMeta(selectedTicker, ds.dates);
    await dispatchWorker(payload, [flat.buffer]);
  };

  const runPair = async () => {
    if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) {
      setErrorMsg("Select two distinct tickers for pair mode.");
      return;
    }
    const dates = await getDates();
    const ratio = await (getYahooPairsRatio as any)(pairTickerA, pairTickerB, dates);
    if (!ratio || ratio.indices.length < 252) {
      throw new Error(`Insufficient pair-ratio history for ${pairTickerA}/${pairTickerB} (need ≥252 daily bars).`);
    }

    const prices = ratio.prices.slice();
    const highs = prices.slice();
    const lows = prices.slice();
    const ratDates = ratio.indices.map((i: number) => dates[i] || "");

    setProgress({ current: 0, total: 0, stage: "compute", fetched: 1, fetchTotal: 1 });

    const cache = makeCache();
    const seriesList = activeIndicators.map((ind) =>
      computeIndicatorSeries(ind, prices, highs, lows, cache, ratDates)
    );
    const flat = flattenFeatureMatrix(seriesList, prices.length);

    const payload = {
      mode: "single",
      features: activeIndicators,
      horizonDays,
      bins,
      comboSize,
      minHits,
      minLift: minLiftPct / 100,
      warmupBars: 252,
      walkForward: walkForwardEnabled ? { enabled: true, trainPct: trainPct / 100 } : undefined,
      single: {
        closes: prices,
        dates: ratDates,
        featureSeriesFlat: flat,
        featureSeriesLen: prices.length,
      },
    };
    captureRunMeta(null, ratDates);
    await dispatchWorker(payload, [flat.buffer]);
  };

  const runPairCombo = async () => {
    if (pairCombo.pairs.length === 0) {
      throw new Error("Select at least one pair in the leg set.");
    }
    const dates = await getDates();
    setProgress({ current: 0, total: 0, stage: "fetch", fetched: 0, fetchTotal: pairCombo.pairs.length });

    const CONCURRENCY = 5;
    const poolItems: any[] = [];
    let fetched = 0;
    const WARMUP = 252;

    const processPair = async (pair: any) => {
      try {
        const ratio = await (getYahooPairsRatio as any)(pair.a, pair.b, dates);
        if (!ratio || ratio.indices.length < WARMUP) return;
        const prices = ratio.prices.slice();
        const highs = prices.slice();
        const lows = prices.slice();
        const ratDates = ratio.indices.map((i: number) => dates[i] || "");
        const cache = makeCache();
        const seriesList = activeIndicators.map((ind) =>
          computeIndicatorSeries(ind, prices, highs, lows, cache, ratDates)
        );
        const flat = flattenFeatureMatrix(seriesList, prices.length);
        poolItems.push({
          ticker: pair.label,
          closes: prices,
          dates: ratDates,
          featureSeriesFlat: flat,
          featureSeriesLen: prices.length,
        });
      } catch { /* skip */ } finally {
        fetched++;
        setProgress((p) => ({ ...p, fetched }));
      }
    };

    const queue = [...pairCombo.pairs];
    const workers = Array.from({ length: CONCURRENCY }, async () => {
      while (queue.length > 0) {
        const pair = queue.shift();
        if (!pair) break;
        await processPair(pair);
      }
    });
    await Promise.all(workers);

    if (poolItems.length === 0) {
      throw new Error("No pair combos had sufficient ratio history (need ≥252 daily bars).");
    }

    setProgress({ current: 0, total: 0, stage: "search", fetched: poolItems.length, fetchTotal: poolItems.length });
    captureRunMeta(null, poolItems[0].dates);

    const transfers = poolItems.map((p) => p.featureSeriesFlat.buffer);
    const payload = {
      mode: "pool",
      features: activeIndicators,
      horizonDays,
      bins,
      comboSize,
      minHits,
      minLift: minLiftPct / 100,
      warmupBars: WARMUP,
      pool: poolItems,
    };
    await dispatchWorker(payload, transfers);
  };

  const runPool = async () => {
    if (poolTickers.length === 0) {
      throw new Error("No tickers available — adjust your universe/classification filter.");
    }
    const tickersToRun = runPoolTickers;
    setPoolDone([]);
    setProgress({ current: 0, total: 0, stage: "fetch", fetched: 0, fetchTotal: tickersToRun.length });

    const CONCURRENCY = 5;
    const WARMUP = freqMode === "weekly" ? 52 : freqMode === "monthly" ? 24 : 252;
    const poolItems: any[] = [];
    let fetched = 0;

    const processTicker = async (ticker: string) => {
      try {
        const item = await rangePoolItem(ticker, { inputSelection, freqMode, activeIndicators });
        if (item) poolItems.push(item);
      } catch { /* skip */ } finally {
        fetched++;
        setProgress((p) => ({ ...p, fetched }));
      }
    };

    const tickerQueue = tickersToRun.map((t: any) => t.ticker);
    const workers = Array.from({ length: CONCURRENCY }, async () => {
      while (tickerQueue.length > 0) {
        const ticker = tickerQueue.shift();
        if (!ticker) break;
        await processTicker(ticker);
      }
    });
    await Promise.all(workers);

    setPoolDone(poolItems.map((p) => ({ ticker: p.ticker })));
    if (poolItems.length === 0) throw new Error("No tickers had sufficient Yahoo history.");

    setProgress({ current: 0, total: 0, stage: "search", fetched: poolItems.length, fetchTotal: poolItems.length });
    captureRunMeta(null, poolItems[0].dates);

    const transfers = poolItems.map((p) => p.featureSeriesFlat.buffer);
    const payload = {
      mode: "pool",
      features: activeIndicators,
      horizonDays,
      bins,
      comboSize,
      minHits,
      minLift: minLiftPct / 100,
      warmupBars: WARMUP,
      pool: poolItems,
    };
    await dispatchWorker(payload, transfers);
  };

  const runBasket = async () => {
    if (basketTickers.length === 0) throw new Error("No basket tickers selected.");

    if (basketMode === "combined") {
      const basketDef = buildBasketOhlc as any;
      setProgress({ current: 0, total: 0, stage: "fetch", fetched: 0, fetchTotal: 1 });
      const combined = await (getBasketOhlc as any)(basketTickers, baskets);
      if (!combined || combined.closes.length < 252) {
        throw new Error("Insufficient history for basket combined series (need ≥252 bars).");
      }
      setProgress({ current: 0, total: 0, stage: "fetch", fetched: 1, fetchTotal: 1 });

      const WARMUP = 252;
      const cache = makeCache();
      const seriesList = activeIndicators.map((ind) =>
        computeIndicatorSeries(ind, combined.closes, combined.highs, combined.lows, cache, (combined as any).dates)
      );
      const flat = flattenFeatureMatrix(seriesList, combined.closes.length);

      setProgress({ current: 0, total: 0, stage: "search", fetched: 1, fetchTotal: 1 });

      const payload = {
        mode: "single",
        features: activeIndicators,
        horizonDays,
        bins,
        comboSize,
        minHits,
        minLift: minLiftPct / 100,
        warmupBars: WARMUP,
        walkForward: walkForwardEnabled ? { enabled: true, trainPct: trainPct / 100 } : undefined,
        single: {
          closes: combined.closes,
          dates: combined.priceDates,
          featureSeriesFlat: flat,
          featureSeriesLen: combined.closes.length,
        },
      };
      captureRunMeta(null, combined.priceDates);
      await dispatchWorker(payload, [flat.buffer]);
      return;
    }

    // Stock-by-stock basket
    setProgress({ current: 0, total: 0, stage: "fetch", fetched: 0, fetchTotal: basketTickers.length });

    const CONCURRENCY = 5;
    const WARMUP = freqMode === "weekly" ? 52 : freqMode === "monthly" ? 24 : 252;
    const poolItems: any[] = [];
    let fetched = 0;

    const processTicker = async (ticker: string) => {
      try {
        const item = await rangePoolItem(ticker, { inputSelection, freqMode, activeIndicators });
        if (item) poolItems.push(item);
      } catch { /* skip */ } finally {
        fetched++;
        setProgress((p) => ({ ...p, fetched }));
      }
    };

    const tickerQueue = [...basketTickers];
    const workers = Array.from({ length: CONCURRENCY }, async () => {
      while (tickerQueue.length > 0) {
        const ticker = tickerQueue.shift();
        if (!ticker) break;
        await processTicker(ticker);
      }
    });
    await Promise.all(workers);

    if (poolItems.length === 0) throw new Error("No basket tickers had sufficient Yahoo history.");

    setProgress({ current: 0, total: 0, stage: "search", fetched: poolItems.length, fetchTotal: poolItems.length });
    captureRunMeta(null, poolItems[0].dates);

    const transfers = poolItems.map((p) => p.featureSeriesFlat.buffer);
    const payload = {
      mode: "pool",
      features: activeIndicators,
      horizonDays,
      bins,
      comboSize,
      minHits,
      minLift: minLiftPct / 100,
      warmupBars: WARMUP,
      pool: poolItems,
    };
    await dispatchWorker(payload, transfers);
  };

  const handleRun = async () => {
    if (activeIndicators.length < comboSize) {
      setErrorMsg(`Select at least ${comboSize} indicators.`);
      return;
    }
    setErrorMsg(null);
    setResult(null);
    setPoolExtras(null);
    setIsRunning(true);
    runStartTokenRef.current = inputTokenRef.current;
    setProgress({ current: 0, total: 0, stage: "", fetched: 0, fetchTotal: 0 });
    try {
      if (mode === "single") await runSingle();
      else if (mode === "pair") await runPair();
      else if (mode === "pairCombo") await runPairCombo();
      else if (mode === "basket") await runBasket();
      else await runPool();
    } catch (err: any) {
      setErrorMsg(err?.message ?? String(err));
    } finally {
      setIsRunning(false);
    }
  };
  useOptimizerRunAll(handleRun); // unified /optimizers "Run selected" fan-out

  const handleCancel = () => {
    workerRef.current?.terminate();
    workerRef.current = null;
    setIsRunning(false);
  };

  // Run disabled logic
  const runDisabled =
    activeIndicators.length < comboSize ||
    (mode === "single" && !selectedTicker) ||
    (mode === "pair" && (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB)) ||
    (mode === "basket" && basketTickers.length === 0) ||
    (mode === "pairCombo" && pairCombo.pairs.length === 0);

  return (
    <div className="h-full overflow-y-auto flex flex-col gap-3 p-3 text-foreground">
      {/* Header */}
      <div className="flex flex-col gap-1">
        <h1 className="text-lg font-bold tracking-tight">Range Optimizer</h1>
        <p className="text-[11px] font-mono text-muted-foreground">
          Discover combinations of indicator value ranges where forward returns are systematically
          better (long bands) or worse (short bands) than baseline. Build any combination of RSI,
          ROC, Stochastic, MA-based features, and HARSI bands — quantile-bucketed across selected
          indicators; uses Yahoo adjusted closes only.
        </p>
      </div>

      {/* PresetBar */}
      <PresetBar
        kind="range"
        captureInputs={() => captureInputs()}
        applyInputs={(s: any) => applyInputs(s)}
        universe={() => (mode === "pool" ? runPoolTickers.map((t: any) => t.ticker) : mode === "basket" ? basketTickers : null)}
        pin={universePin}
      />

      {/* Mode selector */}
      <div className="flex items-center gap-0 bg-card border border-border rounded p-0.5 self-start">
        {(["single", "pool", "pair", "pairCombo", "basket"] as RunMode[]).map((m) => (
          <Hinted key={m} id={`optimizer-mode-${m}`}><button
            type="button"
            onClick={() => setMode(m)}
            disabled={isRunning}
            data-testid={`optimizer-mode-${m}`}
            className={`text-[11px] font-mono px-3 py-1 rounded ${
              mode === m
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-accent/50"
            }`}
          >
            {m === "single"
              ? "Single Ticker"
              : m === "pool"
              ? "Pool Universe"
              : m === "pair"
              ? "Pair (A/B)"
              : m === "pairCombo"
              ? "Pair Combo"
              : "Basket"}
          </button></Hinted>
        ))}
        <span className="text-[10px] font-mono text-muted-foreground ml-2 pr-2">
          {mode === "single"
            ? "Bands learned from one stock's history"
            : mode === "pair"
            ? `Bands learned from ratio ${pairTickerA || "A"}/${pairTickerB || "B"} (daily only)`
            : mode === "pairCombo"
            ? `Bands learned across ${pairCombo.pairs.length} pair${pairCombo.pairs.length !== 1 ? "s" : ""} (daily only)`
            : mode === "basket"
            ? `Basket of ${basketTickers.length} ticker${basketTickers.length !== 1 ? "s" : ""}`
            : `Bands learned across ${runPoolTickers.length} tickers${
                classFilter.hasActiveFilters ? " (filtered)" : ""
              }`}
        </span>
      </div>

      {/* Pool classification filter */}
      {mode === "pool" && classFilter.classFilterUI && (
        <div className="flex flex-col gap-1 p-2 bg-card border border-border rounded">
          <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
            Classification Filter
          </label>
          {classFilter.universeSourceUI}
          {classFilter.classFilterUI}
          <RunSkipNote running={isRunning} attempted={runPoolTickers} results={poolDone} testId="range-clf-skipped" />
        </div>
      )}
      {mode === "pool" && universePin.state && (
        <div className="w-full">
          <UniversePinBanner pin={universePin} liveTickers={pinLiveTickers} available={pinPoolTickers} testIdPrefix="range-pin" />
        </div>
      )}

      {/* Controls bar */}
      <div className="flex flex-wrap items-end gap-3 p-2 bg-card border border-border rounded">
        {mode !== "pair" && mode !== "pairCombo" && frequencyUI}

        {/* Ticker picker by mode */}
        {mode === "single" ? (
          <div className="flex items-end gap-2">
            <div className={isBasketTicker(selectedTicker) ? "opacity-40 pointer-events-none" : ""}>
              <UnifiedTickerPicker
                tickers={filteredByUniverse}
                value={isBasketTicker(selectedTicker) ? "" : selectedTicker}
                onChange={setSelectedTicker}
                disabled={isRunning}
                label="Ticker"
              />
            </div>
            <div className="flex flex-col gap-0.5">
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                Basket
              </label>
              <BasketTickerPill
                activeTicker={selectedTicker}
                onSelectTicker={setSelectedTicker}
                fallbackTicker={filteredByUniverse[0]?.ticker ?? null}
              />
            </div>
            <div className="flex flex-col gap-0.5">
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                Input Series
              </label>
              <InputSeriesSelector
                value={inputSelection}
                onChange={onInputSelection}
                family="range"
                label=""
                symbols={metricCoverageSymbols(selectedTicker)} allowMetric
              />
            </div>
          </div>
        ) : mode === "pair" ? (
          <div className="flex items-end gap-2">
            <UnifiedTickerPicker
              tickers={filteredByUniverse}
              value={pairTickerA}
              onChange={setPairTickerA}
              disabled={isRunning}
              label="A"
            />
            <UnifiedTickerPicker
              tickers={filteredByUniverse}
              value={pairTickerB}
              onChange={setPairTickerB}
              disabled={isRunning}
              label="B"
            />
          </div>
        ) : mode === "pairCombo" ? (
          <div className="flex flex-col gap-1 w-full">
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
              Pair Combo — Leg Set
            </label>
            {pairCombo.ui}
          </div>
        ) : mode === "basket" ? (
          <div className="flex flex-col gap-2">
            <BasketPicker
              tickers={filteredByUniverse}
              value={basketTickers}
              onChange={setBasketTickers}
              disabled={isRunning}
              testIdPrefix="range-basket"
              sourceId={basketSourceId}
              onSourceChange={setBasketSourceId}
            />
            {universePin.state && <UniversePinBanner pin={universePin} liveTickers={basketPin.liveTickers} testIdPrefix="range-basket-pin" />}
            <div className="flex flex-col gap-0.5">
              <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                Basket Run Mode
              </label>
              <div className="flex gap-px" data-testid="range-basket-mode">
                {(["stocks", "combined"] as const).map((bm) => (
                  <Hinted key={bm} id={`range-basket-mode-${bm}`}><button
                    data-testid={`range-basket-mode-${bm}`}
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                      basketMode === bm
                        ? "bg-primary text-primary-foreground"
                        : "bg-background text-muted-foreground hover:text-foreground border border-border"
                    }`}
                    onClick={() => setBasketMode(bm)}
                    disabled={isRunning}
                  >
                    {bm === "stocks" ? "Stock by Stock" : "Combined"}
                  </button></Hinted>
                ))}
              </div>
            </div>
          </div>
        ) : (
          /* Pool size */
          <div className="flex flex-col gap-0.5">
            <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
              Pool Size
            </label>
            <Hinted id="range-pool-size"><input
              data-testid="range-pool-size"
              type="number"
              min={2}
              value={maxPoolTickers ?? ""}
              placeholder="All"
              onChange={(e) => {
                const v = parseInt(e.target.value, 10);
                setMaxPoolTickers(Number.isFinite(v) && v > 0 ? v : null);
              }}
              disabled={isRunning}
              className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-20"
            /></Hinted>
            <span className="text-[9px] font-mono text-muted-foreground">
              {runPoolTickers.length < poolTickers.length ? `using ${runPoolTickers.length} of ${poolTickers.length}` : `all ${poolTickers.length}`}
              {classFilter.hasActiveFilters ? ` filtered (${filteredByUniverse.length} total)` : " in universe"}
            </span>
          </div>
        )}

        {/* Combo Size */}
        <div className="flex flex-col gap-0.5">
          <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
            Combo Size
          </label>
          <Hinted id="range-combo-size"><select
            data-testid="range-combo-size"
            className="text-xs font-mono bg-background border border-border rounded px-2 py-1"
            value={comboSize}
            onChange={(e) => setComboSize(parseInt(e.target.value, 10))}
            disabled={isRunning}
          >
            <option value={2}>2 indicators</option>
            <option value={3}>3 indicators</option>
          </select></Hinted>
        </div>

        {/* Bins */}
        <div className="flex flex-col gap-0.5">
          <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
            Bins
          </label>
          <Hinted id="range-bins"><select
            data-testid="range-bins"
            className="text-xs font-mono bg-background border border-border rounded px-2 py-1"
            value={bins}
            onChange={(e) => setBins(parseInt(e.target.value, 10))}
            disabled={isRunning}
          >
            <option value={3}>3 (terciles)</option>
            <option value={4}>4 (quartiles)</option>
            <option value={5}>5 (quintiles)</option>
            <option value={10}>10 (deciles)</option>
          </select></Hinted>
        </div>

        {/* Horizon */}
        <div className="flex flex-col gap-0.5">
          <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
            Horizon
          </label>
          <Hinted id="range-horizon"><select
            data-testid="range-horizon"
            className="text-xs font-mono bg-background border border-border rounded px-2 py-1"
            value={horizonDays}
            onChange={(e) => setHorizonDays(parseInt(e.target.value, 10))}
            disabled={isRunning}
          >
            {HORIZON_OPTIONS.map((h) => (
              <option key={h.days} value={h.days}>
                {h.label} ({h.days}d)
              </option>
            ))}
          </select></Hinted>
        </div>

        {/* Min Hits */}
        <div className="flex flex-col gap-0.5">
          <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
            Min Hits
          </label>
          <Hinted id="range-min-hits"><input
            data-testid="range-min-hits"
            type="number"
            min={5}
            max={5000}
            value={minHits}
            onChange={(e) => setMinHits(Math.max(5, parseInt(e.target.value, 10) || 30))}
            disabled={isRunning}
            className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-20"
          /></Hinted>
        </div>

        {/* Min Lift */}
        <div className="flex flex-col gap-0.5">
          <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider flex items-center gap-1">
            Min Lift (%) <HintExplainer id="range-stats" />
          </label>
          <Hinted id="range-min-lift"><input
            data-testid="range-min-lift"
            type="number"
            step="0.1"
            min={0}
            max={50}
            value={minLiftPct}
            onChange={(e) => setMinLiftPct(Math.max(0, parseFloat(e.target.value) || 0))}
            disabled={isRunning}
            className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-20"
          /></Hinted>
        </div>

        {/* Walk-Forward */}
        <div className="flex flex-col gap-0.5">
          <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider flex items-center gap-1">
            Walk-Forward <HintExplainer id="range-walk-forward" />
          </label>
          <div className="flex items-center gap-1.5 h-7">
            {mode === "single" ? (
              <>
                <Hinted id="range-walk-forward"><label className="flex items-center gap-1 text-[11px] font-mono">
                  <input
                    data-testid="range-walk-forward"
                    type="checkbox"
                    checked={walkForwardEnabled}
                    onChange={(e) => setWalkForwardEnabled(e.target.checked)}
                    disabled={isRunning}
                    className="accent-primary"
                  />
                  IS/OOS
                </label></Hinted>
                {walkForwardEnabled && (
                  <>
                    <Hinted id="range-train-pct"><input
                      data-testid="range-train-pct"
                      type="number"
                      min={30}
                      max={95}
                      value={trainPct}
                      onChange={(e) =>
                        setTrainPct(Math.min(95, Math.max(30, parseInt(e.target.value, 10) || 70)))
                      }
                      disabled={isRunning}
                      className="text-xs font-mono bg-background border border-border rounded px-1 py-0.5 w-12"
                    /></Hinted>
                    <span className="text-[10px] font-mono text-muted-foreground">% train</span>
                  </>
                )}
              </>
            ) : (
              <span
                className="text-[10px] font-mono text-muted-foreground italic"
                title="Walk-forward requires per-ticker split which is not implemented for pooled cross-sectional search."
              >
                Single mode only
              </span>
            )}
          </div>
        </div>

        {/* Run / Cancel */}
        {isRunning ? (
          <Hinted id="range-cancel"><Button data-testid="range-cancel" size="sm" variant="destructive" onClick={handleCancel} className="h-8">
            <X className="w-3.5 h-3.5 mr-1" />
            Cancel
          </Button></Hinted>
        ) : (
          <Hinted id="range-run"><Button
            size="sm"
            variant="default"
            onClick={handleRun}
            disabled={runDisabled}
            data-testid="range-run"
            className="h-8"
          >
            <Play className="w-3.5 h-3.5 mr-1" />
            Run Search
          </Button></Hinted>
        )}
        {!isRunning && (mode === "pool" || (mode === "basket" && basketMode === "stocks")) && (
          <div className="self-end pb-1">
            <AlertMeButton
              screenId="range-bands"
              route="/range-optimizer"
              presetKey={alertPresetKey("range")}
              getConfig={() => captureInputs()}
              defaultName={`Range · ${activeIndicators.map((i: any) => getIndicatorLabel(i)).join(" + ").slice(0, 60)} · ${horizonDays}d`}
              getSpec={() => {
                if (activeIndicators.length < comboSize) return { error: `Select at least ${comboSize} indicators.` };
                const tickers = mode === "pool" ? runPoolTickers.map((t: any) => t.ticker) : basketTickers;
                if (tickers.length === 0) return { error: "No tickers in scope." };
                return {
                  spec: {
                    tickers, inputSelection, freqMode, activeIndicators,
                    ...(inputMetricOf(inputSelection) ? { metric: inputMetricOf(inputSelection) } : {}),
                    payload: { features: activeIndicators, horizonDays, bins, comboSize, minHits, minLift: minLiftPct / 100 },
                    topBands: 25,
                  },
                  summary: `Every night: rerun this range search on ${tickers.length} names and report names that newly sit in one of the top 25 long or short bands.`,
                };
              }}
              testIdPrefix="range-alert"
            />
          </div>
        )}

        {/* Metric input carried into pool / per-name basket runs (picked in Single mode) */}
        {!isRunning && inputMetricOf(inputSelection) && (mode === "pool" || (mode === "basket" && basketMode === "stocks")) && (
          <div className="text-[10px] font-mono text-amber-300 self-end pb-2">{signalNote(inputSelection)}</div>
        )}
        {/* Combo preview */}
        {comboCount > 0 && !isRunning && (
          <div className="text-[10px] font-mono text-muted-foreground self-end pb-2">
            {comboCount} combo{comboCount === 1 ? "" : "s"} × {Math.pow(bins, comboSize)} buckets each
          </div>
        )}

        {/* Progress */}
        {isRunning && (
          <div className="text-[10px] font-mono text-muted-foreground self-end pb-2 flex flex-col gap-0.5">
            {progress.stage === "fetch" && (
              <span>
                Fetching prices: {progress.fetched}/{progress.fetchTotal}
              </span>
            )}
            {progress.stage === "compute" && <span>Computing features…</span>}
            {progress.stage === "search" && progress.total > 0 && (
              <span>
                Searching: {progress.current}/{progress.total} combos
              </span>
            )}
            {progress.stage === "search" && progress.total === 0 && <span>Searching…</span>}
          </div>
        )}
      </div>

      {/* Indicator panel */}
      <IndicatorPanel
        indicators={indicators}
        selectedIds={selectedIds}
        groupedKinds={groupedKinds}
        toggle={toggleIndicator}
        onAdd={addIndicator}
        onRemove={removeIndicator}
        onEdit={(ind) => setEditingIndicator(ind)}
        disabled={isRunning}
      />

      {/* Edit modal */}
      {editingIndicator && (
        <IndicatorEditModal
          indicator={editingIndicator}
          onClose={() => setEditingIndicator(null)}
          onSave={(updated) => {
            saveIndicator(updated);
            setEditingIndicator(null);
          }}
        />
      )}

      {/* Error */}
      {errorMsg && (
        <div className="text-[11px] font-mono text-red-700 dark:text-red-400 bg-red-500/10 border border-red-500/30 rounded px-2 py-1.5">
          {errorMsg}
        </div>
      )}

      {/* Results */}
      {result && (
        <ResultPanel
          result={result}
          mode={mode}
          poolExtras={poolExtras}
          horizonDays={horizonDays}
          longLimit={longLimit}
          shortLimit={shortLimit}
          setLongLimit={setLongLimit}
          setShortLimit={setShortLimit}
          firingMode={firingMode}
          setFiringMode={setFiringMode}
          firingN={firingN}
          setFiringN={setFiringN}
          runMeta={runMeta}
          onPlot={handlePlotBand}
          cfLong={cfLongBands}
          cfShort={cfShortBands}
          tickerLabel={
            mode === "single"
              ? selectedTicker
              : mode === "pair"
              ? `${pairTickerA}/${pairTickerB}`
              : mode === "pairCombo"
              ? `pair-combo-${pairCombo.pairs.length}`
              : mode === "basket"
              ? `basket-${basketTickers.length}`
              : `pool-${poolTickers.length}`
          }
        />
      )}
    </div>
  );
}
