import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { Shield as CointIcon } from "lucide-react";
import { CreateAlertButton } from "@/stock-alerts/viz/create-alert";
import { screenerAlertPrefill } from "@/stock-alerts/viz/screener-prefill";
import { PairsCointegrationScreener } from "@/components/screener/PairsCointegrationScreener";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getTickers, getMetricSeries, formatMetricDisplay, getTradingDates } from "@/lib/dataService";
import { isFreshTime } from "@/lib/freshness";
import MetricPicker, { inCategories, VALUATION_CATEGORIES } from "@/components/MetricPicker";
import { metricCoverageSymbols } from "@/lib/useMetricCoverage";

// Relative Value panel: the classic choices stay pinned at the top of the
// (now searchable, category-complete) valuation / growth pickers.
const RV_VAL_COMMON = [{ category: "Common", metrics: [
  "P/FFO FY2", "P/FFO LTM", "P/AFFO FY2", "EV/EBITDA FY2", "EV/EBITDA LTM", "P/E FY2", "P/E LTM",
  "Dividend Yield", "FFO Yield FY2", "AFFO Yield FY2",
] }];
const RV_GROWTH_COMMON = [{ category: "Common", metrics: [
  "FY1 FFO Growth", "FY2 FFO Growth", "FY2 AFFO Growth", "FY1 EPS Growth", "FY2 EPS Growth", "FY2 EBITDA Growth", "Sales LTM YoY%",
] }];
import type { TickerMeta } from "@/lib/dataService";
import {
  computeSMA,
  computeEMA,
  computeHMA,
  computeRSI,
  computeROC,
  computeMACD,
  computeBollingerBands,
  computeATR,
  computeStochastic,
  computeOBV,
} from "@/lib/indicators";
import type { DataPoint } from "@/lib/indicators";
import {
  alignSeries,
  computeDerived,
  DERIVED_DEFS,
  type DerivedType,
  type TV,
} from "@/lib/pairMath";
import { useUniverse } from "@/lib/universeContext";
import { useBasketScope, BasketScopeSelect, BasketPriceOnlyNote } from "@/components/BasketScopeSelect";
import { useBasketOutsiders } from "@/lib/basketMembers";
import { useGroupScope } from "@/lib/useGroupScope";
import { inSelection, type ScopeRow } from "@/lib/groupScope";
import { toListingRow } from "@/lib/scopeListing";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { SourceToggle } from "@/components/SourceToggle";
import { AddGroupButton } from "@/components/GroupRunButton";
import { fetchPairsScreen } from "@/lib/pairsScreenFetch";
import { SAVE_ROWS } from "@/lib/pairsScreenerMath";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { MA_TYPES, computeMaByType, type MaType } from "@/lib/maEngine";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import DateInput from "@/components/DateInput";
import { Badge } from "@/components/ui/badge";
import {
  Filter,
  Plus,
  X,
  Play,
  Search,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ChevronRight,
  AlertCircle,
  ListFilter,
  Check,
  ArrowRightLeft,
  Download,
  Clock,
  Calendar,
  Save,
  Trash2,
  FolderOpen,
  Globe,
  ChevronDown as ChevronDownIcon,
} from "lucide-react";
import ClassificationFilters, { ClassFilterRow, TagPills, useTickerClassFilter } from "@/components/ClassificationFilters";
import { tagSearchText } from "@/lib/tickerTags";
import { GlobalPickerSwitch } from "@/components/GlobalTickerPicker";
import { useGeoFilter } from "@/lib/useGeoFilter";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandInput,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { apiRequest } from "@/lib/queryClient";
import { computeRvVerdictBatch } from "@/lib/rvVerdict";
import { navigateToTicker, navigateToPairs } from "@/lib/navigateToPairs";
import { sendConfigToCharts, type HandoffIndicator, type HandoffSeries } from "@/lib/chartIndicatorHandoff";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { usePairComboPicker } from "@/lib/usePairComboPicker";
import type { ScreenerPreset } from "@shared/schema";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { ColHead } from "@/components/ColHead";
import type { Hint } from "@/lib/hints/types";
import { PS, PSH } from "@/lib/columns/pairStats";

import { screenAlertConditions, splitConditions, type AlertScanReport } from "@/lib/screenerAlertScan";
import { formatMatchDate } from "@/lib/timeFormat";
import { useTimeZone } from "@/lib/timeZone";
import { AlertConditionEditor, AlertScanNote } from "@/stock-alerts/viz/alert-scan/alert-condition";
import { ALERT_TIMEFRAME_LABELS, conditionsProblem, hasMatchDate, isAlertCondition, newAlertTests, CONDITION_FREQS, condFreqOf, conditionNeedsWorkbook, isPriceField, DEFAULT_METRIC, INDICATOR_TYPES, ENGINE_MA_TYPES, INDICATOR_DEFAULTS, SOURCE_TYPES, OPERATORS, OPERATOR_LABELS, LOOKBACK_OPTIONS, LOOKBACK_PRESETS, CONDITION_UNITS_VERSION, isUnitsV2RescaledMetric, LEVEL_INDICATORS, SCALE_LINEAR_INDICATORS, leftRescaledInV2, migrateConditionUnits, newCondition, SCREENER_TEMPLATES, applyIndicator, screenerIndicatorHandoff, screenerChartConfig, resolveSourceSeries, percentileRank, compareOp, getLookbackRange, cutDatesAsOf, evaluateCondition, conditionLabel, fmtValue, INDICATOR_GROUPS, type IndicatorType, type SourceType, type Operator, type RightType, type IndicatorConfig, type LookbackMode, type ScreenerCondition, type RvVerdict, type ScreenerResult, type ScreenerTemplate, screenTicker } from "@/lib/stockScreenerEngine";
import { AlertMeButton } from "@/components/AlertMeButton";
import { useClassTaxonomy, visibleClassKey } from "@/lib/classLevels";
import { useFundamentalPeriods, periodLabelFor } from "@/lib/fundamentalPeriods";
import PeriodChip from "@/components/PeriodChip";
import { EvHeldMark, ValuationAsOfChip, ValuationRowMark } from "@/components/ValuationAsOf";
import { asOfCsvCols, useValuationAsOf, valuationTitle } from "@/lib/valuationAsOf";

function IndicatorPicker({
  value,
  onChange,
  compact = false,
}: {
  value?: IndicatorConfig;
  onChange: (v: IndicatorConfig | undefined) => void;
  compact?: boolean;
}) {
  const selected = value?.type ?? "None";
  const period = value?.period ?? 20;
  // OBV has no meaningful period param
  const showPeriod = value && value.type !== "OBV";

  return (
    <div className="flex items-center gap-1">
      <Select
        value={selected}
        onValueChange={(v) => {
          if (v === "None") {
            onChange(undefined);
          } else {
            const t = v as IndicatorType;
            onChange({ type: t, period: value?.period ?? INDICATOR_DEFAULTS[t] ?? 20 });
          }
        }}
      >
        <SelectTrigger
          className="h-7 text-[11px] border-border bg-muted/20 focus:ring-0 focus:ring-offset-0 w-auto shrink-0"
          style={{ minWidth: 150 }}
          data-testid="select-indicator-type"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="text-xs max-h-72">
          <SelectItem value="None" className="text-xs py-1">None</SelectItem>
          {INDICATOR_GROUPS.map((g) => (
            <div key={g.label}>
              <div className="px-2 py-1 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                {g.label}
              </div>
              {g.types.map((t) => (
                <SelectItem key={t} value={t} className="text-xs py-1 pl-4">
                  {t}
                </SelectItem>
              ))}
            </div>
          ))}
        </SelectContent>
      </Select>
      {showPeriod && (
        <Input
          type="number"
          min={1}
          max={500}
          value={period}
          onChange={(e) => {
            const p = parseInt(e.target.value) || 1;
            onChange({ type: value.type, period: Math.max(1, p) });
          }}
          className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
          data-testid="input-indicator-period"
        />
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// Pairs extras: relative multiple z band + MA slope state
// (computed server-side in /api/pairs-screen → server/pairsScreenExtras.ts;
// the band / state / N-bars are client-side filters over the returned rows,
// so changing them re-filters instantly without a re-run).
// ─────────────────────────────────────────────

interface PairsRelCfg {
  enabled: boolean;
  metric: string;
  /** Trailing aligned observations; 0 = full history. */
  lookback: number;
  orient: "cheapFirst" | "asis";
  zMin: number | null;
  zMax: number | null;
}

type PairsMaState =
  | "any" | "rising" | "falling" | "curvUp" | "curvDown" | "bottoming" | "topping"
  | "slopeTurnUp" | "slopeTurnDown" | "curvTurnUp" | "curvTurnDown";

interface PairsMaCfg {
  enabled: boolean;
  source: "screen" | "rel";
  maType: MaType;
  period: number;
  slopeLookback: number;
  state: PairsMaState;
  /** Bars window for the "turned" states. */
  within: number;
}

const DEFAULT_PAIRS_REL: PairsRelCfg = {
  enabled: false, metric: "P/FFO FY2", lookback: 1260, orient: "cheapFirst", zMin: null, zMax: -2,
};
const DEFAULT_PAIRS_MA: PairsMaCfg = {
  // Slope L 10, not /ma-slope's 3: on a daily DEMA20 pair ratio the L=3
  // curvature regime flips every ~2 bars (median), which makes "curving up" a
  // coin toss; L=10 roughly halves the flip rate.
  enabled: false, source: "screen", maType: "DEMA", period: 20, slopeLookback: 10, state: "curvUp", within: 5,
};

const REL_LOOKBACKS = [
  { label: "1Y", value: 252 },
  { label: "3Y", value: 756 },
  { label: "5Y", value: 1260 },
  { label: "10Y", value: 2520 },
  { label: "All", value: 0 },
];

const REL_BANDS: { label: string; zMin: number | null; zMax: number | null; asisOnly?: boolean }[] = [
  { label: "≤ −2σ", zMin: null, zMax: -2 },
  { label: "−2 to −1σ", zMin: -2, zMax: -1 },
  { label: "≤ −1σ", zMin: null, zMax: -1 },
  { label: "+1 to +2σ", zMin: 1, zMax: 2, asisOnly: true },
  { label: "≥ +2σ", zMin: 2, zMax: null, asisOnly: true },
  { label: "Any", zMin: null, zMax: null },
];

const MA_STATE_OPTS: { key: PairsMaState; label: string; tip: string }[] = [
  { key: "any", label: "Any (columns only)", tip: "No MA filter — just add the slope/curvature columns" },
  { key: "curvUp", label: "Curving up", tip: "Curvature regime up: the slope itself is rising (last curvature inflection was up)" },
  { key: "curvDown", label: "Curving down", tip: "Curvature regime down: the slope is falling" },
  { key: "bottoming", label: "Bottoming (curv ↑, slope ↓)", tip: "Still in a down-slope regime but the slope has started rising — early turn" },
  { key: "topping", label: "Topping (curv ↓, slope ↑)", tip: "Still in an up-slope regime but the slope has started falling" },
  { key: "rising", label: "Slope rising", tip: "Slope regime up (last slope inflection was up)" },
  { key: "falling", label: "Slope falling", tip: "Slope regime down" },
  { key: "curvTurnUp", label: "Curvature turned ↑ ≤ N bars", tip: "Curvature inflected up within the last N bars" },
  { key: "curvTurnDown", label: "Curvature turned ↓ ≤ N bars", tip: "Curvature inflected down within the last N bars" },
  { key: "slopeTurnUp", label: "Slope turned ↑ ≤ N bars", tip: "Slope inflected up within the last N bars" },
  { key: "slopeTurnDown", label: "Slope turned ↓ ≤ N bars", tip: "Slope inflected down within the last N bars" },
];

function pairMatchesMaState(r: any, state: PairsMaState, within: number): boolean {
  switch (state) {
    case "any": return true;
    case "rising": return r.maSlopeDir === "up";
    case "falling": return r.maSlopeDir === "down";
    case "curvUp": return r.maCurvDir === "up";
    case "curvDown": return r.maCurvDir === "down";
    case "bottoming": return r.maCurvDir === "up" && r.maSlopeDir === "down";
    case "topping": return r.maCurvDir === "down" && r.maSlopeDir === "up";
    case "slopeTurnUp": return r.maSlopeDir === "up" && r.maSlopeBarsAgo != null && r.maSlopeBarsAgo <= within;
    case "slopeTurnDown": return r.maSlopeDir === "down" && r.maSlopeBarsAgo != null && r.maSlopeBarsAgo <= within;
    case "curvTurnUp": return r.maCurvDir === "up" && r.maCurvBarsAgo != null && r.maCurvBarsAgo <= within;
    case "curvTurnDown": return r.maCurvDir === "down" && r.maCurvBarsAgo != null && r.maCurvBarsAgo <= within;
  }
}

/** Server-side part of the extras config — a change here needs a re-run. */
function pairsExtrasRequest(rel: PairsRelCfg, ma: PairsMaCfg) {
  const needRel = rel.enabled || (ma.enabled && ma.source === "rel");
  return {
    relMult: needRel
      ? { metric: rel.metric, lookback: rel.lookback, orient: rel.enabled ? rel.orient : "asis" }
      : undefined,
    maState: ma.enabled
      ? { source: ma.source, maType: ma.maType, period: ma.period, slopeLookback: ma.slopeLookback }
      : undefined,
  };
}

// ── Single-mode result headers (docs/plain-english-headers-plan.md §B6) ──
// One header per condition: the screened value plus the test it had to pass,
// e.g. "RSI(14) < 30". Keys (cond.id / "<id>-date" / rv_*) are unchanged.
function singleCondHeader(cond: ScreenerCondition): string {
  if (isAlertCondition(cond)) {
    const a = cond.alert ?? newAlertTests();
    const first = a.tests[0]?.label ?? "no test yet";
    return `${first}${a.tests.length > 1 ? ` +${a.tests.length - 1}` : ""} (${ALERT_TIMEFRAME_LABELS[a.timeframe]})`;
  }
  const left = cond.leftIndicator ? `${cond.leftIndicator.type}(${cond.leftIndicator.period})` : cond.leftMetric;
  const op = OPERATOR_LABELS[cond.operator] ?? cond.operator;
  let right = "";
  if (cond.rightType === "value") right = String(cond.rightValue ?? "");
  else if (cond.rightType === "metric") {
    const rm = cond.rightMetric ?? DEFAULT_METRIC;
    right = cond.rightIndicator ? `${cond.rightIndicator.type}(${cond.rightIndicator.period})` : rm;
  } else {
    const lb = LOOKBACK_OPTIONS.find((o) => o.value === (cond.lookbackDays ?? 252))?.label ?? "1Y";
    right = `${cond.rightPercentile ?? 50}th %ile (${lb})`;
  }
  return `${left} ${op} ${right}`.trim();
}
function singleCondHint(cond: ScreenerCondition): Hint {
  if (isAlertCondition(cond)) {
    return { does: `What the alert engine's indicators read on the bar the condition was true. Condition: ${conditionLabel(cond)}.`, note: "From the alert price database, which can be on a different day than the rest of the screen." };
  }
  const lookback = (cond.lookbackMode ?? "now") !== "now";
  return {
    does: lookback
      ? `Value of the left side on the most recent day the condition was true (see "Last true on"); the latest value when it never was. Condition: ${conditionLabel(cond)}.`
      : `Value of the left side on the run date. Condition: ${conditionLabel(cond)}.`,
  };
}
const SINGLE_RV_COLS: Record<"rv_label" | "rv_prem_pct" | "rv_growth_pct" | "rv_prem_gap", { label: string; hint: Hint }> = {
  rv_label: {
    label: "RV verdict (premium vs growth)",
    hint: { does: "Relative-value verdict: is the valuation premium to the peer median cheap or rich for the growth gap vs peers, judged against this name's own history?", read: "Attractive / Neutral / Expensive. Hover a verdict for the reason." },
  },
  rv_prem_pct: {
    label: "Premium %ile at this growth (0–100)",
    hint: { does: "Today's valuation premium to the peer median, ranked among this name's own past days when its growth gap vs peers was similar.", read: "Lower = cheaper than history usually paid for this growth. ≤ 25 counts as cheap, ≥ 75 as rich." },
  },
  rv_growth_pct: {
    label: "Growth %ile at this premium (0–100)",
    hint: { does: "Today's growth gap vs the peer median, ranked among this name's own past days when its premium was similar.", read: "Higher = stronger growth than history usually came with at this premium. ≥ 75 counts as strong." },
  },
  rv_prem_gap: {
    label: "Premium vs fair (pp)",
    hint: { does: "Today's premium to the peer median minus the median premium on past days with a similar growth gap, in percentage points.", read: "Below 0 = trading below its fair-for-growth premium." },
  },
};

// ─────────────────────────────────────────────
// Sub-component: MetricSelect
// ─────────────────────────────────────────────
// Trigger look shared by every metric picker in a condition row.
const COND_METRIC_TRIGGER = "h-7 text-[11px] border-border bg-muted/20";

// ─────────────────────────────────────────────
// Sub-component: TickerSelect (for second ticker in corr/derived)
// ─────────────────────────────────────────────
function TickerSelect({
  value,
  onChange,
  tickers,
  width = 100,
}: {
  value: string;
  onChange: (v: string) => void;
  tickers: TickerMeta[];
  width?: number;
}) {
  const [open, setOpen] = useState(false);
  const selected = tickers.find((t) => t.ticker === value);
  // Classification + custom tag chips, same as every other ticker picker.
  const clf = useTickerClassFilter(tickers);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          className="h-7 text-[11px] border border-border bg-muted/20 rounded-md px-2 flex items-center justify-between gap-1 truncate font-mono hover:bg-muted/40 focus:outline-none focus:ring-0"
          style={{ width }}
          data-testid="select-ticker2"
          title={selected ? `${selected.ticker} — ${selected.name}` : value ? `${value} (Global / Yahoo prices)` : "Select ticker"}
        >
          <span className="truncate">
            {selected ? (
              <>
                <span>{selected.ticker}</span>
                <span className="ml-1 text-muted-foreground text-[10px]">{selected.name}</span>
              </>
            ) : value ? (
              <span>{value}</span>
            ) : (
              <span className="text-muted-foreground">Select…</span>
            )}
          </span>
          <ChevronDownIcon size={10} className="text-muted-foreground shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[420px] p-0" align="start">
        {/* Global switch: a benchmark outside the workbook (SPY, TLT…) — its close
            comes through the Yahoo fallback in getMetricSeries. */}
        <GlobalPickerSwitch workbook={tickers as any[]} onPick={(sym) => { onChange(sym.toUpperCase()); setOpen(false); }} testIdPrefix="select-ticker2" height={260}>
        <ClassFilterRow filters={clf.classFilters} onChange={clf.setClassFilters} options={clf.classOptions} testIdPrefix="select-ticker2" />
        <Command
          filter={(val, search) => {
            const v = search.toLowerCase().trim();
            return v ? (val.includes(v) ? 1 : 0) : 1;
          }}
        >
          <CommandInput
            placeholder="Search ticker or name…"
            className="h-8 text-xs"
            data-testid="input-ticker2-search"
          />
          <CommandList className="max-h-[260px]">
            <CommandEmpty>No ticker found.</CommandEmpty>
            <CommandGroup>
              {clf.filtered.map((t) => (
                <CommandItem
                  key={t.ticker}
                  value={`${t.ticker} ${t.name} ${tagSearchText(t)}`.toLowerCase()}
                  onSelect={() => {
                    onChange(t.ticker);
                    setOpen(false);
                  }}
                  className="text-xs py-1 cursor-pointer"
                  data-testid={`option-ticker2-${t.ticker}`}
                >
                  <span className="font-mono w-14 shrink-0 whitespace-nowrap">{t.ticker}</span>
                  <span className="ml-1 text-muted-foreground text-[10px] flex-1 min-w-0 truncate" title={t.name}>
                    {t.name}
                  </span>
                  <TagPills row={t} />
                  {value === t.ticker && (
                    <Check size={10} className="ml-auto text-primary shrink-0" />
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
        </GlobalPickerSwitch>
      </PopoverContent>
    </Popover>
  );
}

// ─────────────────────────────────────────────
// Sub-component: DerivedTypeSelect
// ─────────────────────────────────────────────
const DERIVED_GROUPS_UI = ["Core", "Z-Score", "Stats"] as const;

function DerivedTypeSelect({
  value,
  onChange,
}: {
  value: DerivedType;
  onChange: (v: DerivedType) => void;
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as DerivedType)}>
      <SelectTrigger
        className="h-7 text-[11px] border-border bg-muted/20 focus:ring-0 focus:ring-offset-0"
        style={{ width: 110 }}
        data-testid="select-derived-type"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="text-xs max-h-72">
        {DERIVED_GROUPS_UI.map((g) => (
          <div key={g}>
            <div className="px-2 py-1 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
              {g}
            </div>
            {DERIVED_DEFS.filter((d) => d.group === g).map((d) => (
              <SelectItem key={d.type} value={d.type} className="text-xs py-1 pl-4" title={d.tip}>
                {d.label}
              </SelectItem>
            ))}
          </div>
        ))}
      </SelectContent>
    </Select>
  );
}

// ─────────────────────────────────────────────
// Sub-component: ConditionRow
// ─────────────────────────────────────────────
function ConditionRow({
  condition,
  index,
  onChange,
  onRemove,
  tickers,
}: {
  condition: ScreenerCondition;
  index: number;
  onChange: (updated: ScreenerCondition) => void;
  onRemove: () => void;
  tickers: TickerMeta[];
}) {
  const c = condition;
  const srcType = c.sourceType ?? "metric";

  function patch(partial: Partial<ScreenerCondition>) {
    onChange({ ...c, ...partial });
  }

  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5 py-2 px-2 rounded border border-border/60 bg-muted/10">
      {/* AND badge (shown from 2nd condition onwards) */}
      {index > 0 && (
        <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest mr-1 w-7">
          AND
        </span>
      )}
      {index === 0 && (
        <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest mr-1 w-7">
          IF
        </span>
      )}

      {/* SOURCE TYPE TOGGLE */}
      <div className="flex rounded overflow-hidden border border-border/60 h-7">
        {SOURCE_TYPES.map((st) => (
          <button
            key={st.value}
            onClick={() => {
              const p: Partial<ScreenerCondition> = { sourceType: st.value };
              if (st.value === "alert") {
                patch({ ...p, alert: c.alert ?? newAlertTests() });
                return;
              }
              // Set sensible defaults when switching source type
              if (st.value !== "metric" && !c.sourceTicker2 && tickers.length > 0) {
                p.sourceTicker2 = tickers[0]?.ticker ?? "";
                p.sourceMetric2 = "close";
                p.derivedWindow = 60;
              }
              if (st.value === "derived" && !c.derivedType) {
                p.derivedType = "ratio";
              }
              patch(p);
            }}
            className={`px-1.5 text-[10px] font-medium transition-colors ${
              srcType === st.value
                ? "bg-primary text-primary-foreground"
                : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
            }`}
            data-testid={`btn-source-type-${st.value}`}
          >
            {st.label}
          </button>
        ))}
      </div>

      {srcType === "alert" ? <AlertConditionEditor value={c.alert ?? newAlertTests()} onChange={(alert) => patch({ alert })} /> : <>
      {/* LEFT SIDE — Metric 1 (always shown) */}
      {/* App-wide searchable picker; "select-metric" is the historical id of the left metric */}
      <MetricPicker
        value={c.leftMetric}
        onChange={(v) => patch({ leftMetric: v })}
        testId="select-metric"
        triggerClassName={COND_METRIC_TRIGGER}
        triggerStyle={{ width: 148 }}
      />

      {/* Correlation / Derived: show Ticker 2 + Metric 2 + Window */}
      {srcType !== "metric" && (
        <>
          <span className="text-[10px] text-muted-foreground font-medium">×</span>
          <TickerSelect
            value={c.sourceTicker2 ?? (tickers[0]?.ticker ?? "")}
            onChange={(v) => patch({ sourceTicker2: v })}
            tickers={tickers}
            width={90}
          />
          <MetricPicker
            value={c.sourceMetric2 ?? "close"}
            onChange={(v) => patch({ sourceMetric2: v })}
            testId="select-metric-2"
            symbols={metricCoverageSymbols(c.sourceTicker2 ?? tickers[0]?.ticker)}
            triggerClassName={COND_METRIC_TRIGGER}
            triggerStyle={{ width: 120 }}
          />
          <div className="flex items-center gap-0.5">
            <span className="text-[10px] text-muted-foreground">win</span>
            <Input
              type="number"
              min={5}
              max={2000}
              value={c.derivedWindow ?? 60}
              onChange={(e) => patch({ derivedWindow: Math.max(5, parseInt(e.target.value) || 60) })}
              className="h-7 w-12 text-[11px] bg-muted/20 border-border text-center px-0.5"
              data-testid="input-derived-window"
            />
          </div>
        </>
      )}

      {/* Derived: show derived type selector */}
      {srcType === "derived" && (
        <DerivedTypeSelect
          value={c.derivedType ?? "ratio"}
          onChange={(v) => patch({ derivedType: v })}
        />
      )}

      {/* Bars: daily, or completed weekly / monthly bars (indicator periods count those bars) */}
      <div className="flex rounded overflow-hidden border border-border/60 h-7" data-testid="cond-freq"
        title="Bars this condition runs on: D = daily; W / M = completed weeks / months (the forming one is left out until it closes). The indicator period counts these bars (SMA 40 on W = 40-week MA); lookbacks stay in trading days.">
        {CONDITION_FREQS.map((f) => (
          <button key={f.value} type="button" onClick={() => patch({ freq: f.value === "daily" ? undefined : f.value })}
            className={`px-1.5 text-[10px] font-mono ${condFreqOf(c) === f.value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted/40"}`}
            data-testid={`cond-freq-${f.value}`}>{f.label}</button>
        ))}
      </div>

      {/* Indicator on top of source series */}
      <IndicatorPicker
        value={c.leftIndicator}
        onChange={(v) => patch({ leftIndicator: v })}
      />

      {/* OPERATOR */}
      <Select
        value={c.operator}
        onValueChange={(v) => patch({ operator: v as Operator })}
      >
        <SelectTrigger
          className="h-7 w-[100px] text-[11px] border-border bg-muted/20 focus:ring-0 focus:ring-offset-0"
          data-testid="select-operator"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="text-xs">
          {OPERATORS.map((op) => (
            <SelectItem key={op} value={op} className="text-xs py-1">
              {OPERATOR_LABELS[op]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {/* RIGHT SIDE TYPE TOGGLE */}
      <div className="flex rounded overflow-hidden border border-border/60 h-7">
        {(["value", "metric", "percentile"] as RightType[]).map((rt) => (
          <button
            key={rt}
            onClick={() => patch({ rightType: rt })}
            className={`px-2 text-[10px] font-medium transition-colors ${
              c.rightType === rt
                ? "bg-primary text-primary-foreground"
                : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
            }`}
            data-testid={`btn-right-type-${rt}`}
          >
            {rt === "value" ? "Value" : rt === "metric" ? "Metric" : "Pctile"}
          </button>
        ))}
      </div>

      {/* RIGHT SIDE INPUTS */}
      {c.rightType === "value" && (
        <Input
          type="number"
          value={c.rightValue ?? ""}
          onChange={(e) => patch({ rightValue: parseFloat(e.target.value) || 0 })}
          className="h-7 w-20 text-[11px] bg-muted/20 border-border text-center px-1"
          placeholder="value"
          data-testid="input-right-value"
        />
      )}

      {c.rightType === "metric" && (
        <>
          <MetricPicker
            value={c.rightMetric ?? DEFAULT_METRIC}
            onChange={(v) => patch({ rightMetric: v })}
            testId="select-metric-right"
            triggerClassName={COND_METRIC_TRIGGER}
            triggerStyle={{ width: 148 }}
          />
          <IndicatorPicker
            value={c.rightIndicator}
            onChange={(v) => patch({ rightIndicator: v })}
          />
        </>
      )}

      {c.rightType === "percentile" && (
        <>
          <div className="flex items-center gap-1">
            <Input
              type="number"
              min={1}
              max={99}
              value={c.rightPercentile ?? 50}
              onChange={(e) => patch({ rightPercentile: Math.max(1, Math.min(99, parseInt(e.target.value) || 50)) })}
              className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
              data-testid="input-percentile"
            />
            <span className="text-[10px] text-muted-foreground">pctile</span>
          </div>
          <Select
            value={String(c.lookbackDays ?? 252)}
            onValueChange={(v) => patch({ lookbackDays: parseInt(v) })}
          >
            <SelectTrigger
              className="h-7 w-16 text-[11px] border-border bg-muted/20 focus:ring-0 focus:ring-offset-0"
              data-testid="select-lookback"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="text-xs">
              {LOOKBACK_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={String(o.value)} className="text-xs py-1">
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </>
      )}

      {/* LOOKBACK CONTROLS */}
      <div className="flex items-center gap-1 ml-1 border-l border-border/40 pl-1.5">
        {/* Now / Lookback toggle */}
        <div className="flex rounded overflow-hidden border border-border/60 h-7">
          <button
            onClick={() => patch({ lookbackMode: "now" })}
            className={`px-1.5 text-[10px] font-medium transition-colors flex items-center gap-0.5 ${
              (c.lookbackMode ?? "now") === "now"
                ? "bg-primary text-primary-foreground"
                : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
            }`}
            data-testid="btn-lookback-now"
            title="Evaluate at latest data point only"
          >
            Now
          </button>
          <button
            onClick={() => patch({ lookbackMode: "preset", lookbackPresetDays: c.lookbackPresetDays ?? 21 })}
            className={`px-1.5 text-[10px] font-medium transition-colors flex items-center gap-0.5 ${
              (c.lookbackMode ?? "now") === "preset"
                ? "bg-primary text-primary-foreground"
                : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
            }`}
            data-testid="btn-lookback-preset"
            title="True at any point in preset window"
          >
            <Clock size={9} />
            Lookback
          </button>
          <button
            onClick={() => patch({ lookbackMode: "custom" })}
            className={`px-1.5 text-[10px] font-medium transition-colors flex items-center gap-0.5 ${
              (c.lookbackMode ?? "now") === "custom"
                ? "bg-primary text-primary-foreground"
                : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
            }`}
            data-testid="btn-lookback-custom"
            title="True at any point in custom date range"
          >
            <Calendar size={9} />
            Range
          </button>
        </div>

        {/* Preset pills */}
        {(c.lookbackMode ?? "now") === "preset" && (
          <div className="flex rounded overflow-hidden border border-border/60 h-7">
            {LOOKBACK_PRESETS.map((p) => (
              <button
                key={p.days}
                onClick={() => patch({ lookbackPresetDays: p.days })}
                className={`px-1.5 text-[10px] font-medium transition-colors ${
                  (c.lookbackPresetDays ?? 21) === p.days
                    ? "bg-accent text-accent-foreground"
                    : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
                }`}
                data-testid={`btn-lb-preset-${p.label}`}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}

        {/* Custom date range */}
        {(c.lookbackMode ?? "now") === "custom" && (
          <div className="flex items-center gap-1">
            <DateInput
              value={c.lookbackStartDate ?? ""}
              onChange={(v) => patch({ lookbackStartDate: v })}
              className="h-7 w-[120px] text-[10px] bg-muted/20 border-border px-1"
              buttonClassName="h-7 w-7"
              data-testid="input-lb-start-date"
            />
            <span className="text-[10px] text-muted-foreground">–</span>
            <DateInput
              value={c.lookbackEndDate ?? ""}
              onChange={(v) => patch({ lookbackEndDate: v })}
              className="h-7 w-[120px] text-[10px] bg-muted/20 border-border px-1"
              buttonClassName="h-7 w-7"
              data-testid="input-lb-end-date"
            />
          </div>
        )}
      </div>
      </>}

      {/* REMOVE */}
      <button
        onClick={onRemove}
        className="ml-auto h-6 w-6 flex items-center justify-center rounded hover:bg-destructive/20 text-muted-foreground hover:text-destructive transition-colors"
        data-testid="btn-remove-condition"
        aria-label="Remove condition"
      >
        <X size={13} />
      </button>
    </div>
  );
}

// ─────────────────────────────────────────────
// Sort state
// ─────────────────────────────────────────────
/** Screener › Pairs / Pair Combo column: header, hover and filter in one place. */
interface PairsColDef { key: string; label: string; hint: Hint; align?: "left"; type: "num" | "text" | "cat"; get: (r: any) => any }

type SortKey = "ticker" | "name" | "sector" | "rv_label" | "rv_prem_pct" | "rv_growth_pct" | "rv_prem_gap" | string;
interface SortState {
  key: SortKey;
  dir: "asc" | "desc";
}

// ─────────────────────────────────────────────
// Main Screener component
// ─────────────────────────────────────────────
export type ScreenerMode = "single" | "pairs" | "pairCombo" | "coint";
/** `initialMode`: alias entrance (/pair-screener → the Cointegration mode) — wins over the restored mode on that visit. */
export default function Screener({ initialMode }: { initialMode?: ScreenerMode } = {}) {
  // Parsed fundamentals: "2Q26" chip after a condition's value.
  const fundPeriods = useFundamentalPeriods();
  const {
    universeTickers,
    isFiltered,
    filteredCount,
    totalCount,
    filters: universeFilters,
    setFilters: setUniverseFilters,
    search: universeSearch,
    setSearch: setUniverseSearch,
    manualTickers: universeManualTickers,
    setManualTickers: setUniverseManualTickers,
  } = useUniverse();
  const basketScope = useBasketScope("reit-viz:basket-scope:screener");
  const universePin = useUniversePin();
  const [showUniverseFilter, setShowUniverseFilter] = useState(true);

  const [conditions, setConditions] = useState<ScreenerCondition[]>([newCondition()]);
  const [results, setResults] = useState<ScreenerResult[]>([]);
  const [hasRun, setHasRun] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number } | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [sort, setSort] = useState<SortState>({ key: "ticker", dir: "asc" });

  // Pairs screening state
  const [screenMode, setScreenMode] = useState<ScreenerMode>("single");
  // RV (relative-value) verdict filter — applied after other conditions (single mode)
  const [rvFilter, setRvFilter] = useState<"all" | "attractive" | "expensive" | "neutral">("all");
  const classTax = useClassTaxonomy();
  const [rvDimension, setRvDimension] = useState<string>("subindustry");
  const [rvValMetric, setRvValMetric] = useState("P/FFO FY2");
  const [rvGrowthMetric, setRvGrowthMetric] = useState("FY2 FFO Growth");
  const [rvBand, setRvBand] = useState(0.5);
  const [lastRunConditions, setLastRunConditions] = useState<ScreenerCondition[] | null>(null);
  // "As of": every mode screens the data up to this date (what the screen
  // showed that day). Empty = latest. Alerts can't take it (they run nightly).
  const [asOf, setAsOf] = useState("");
  const [lastRunAsOf, setLastRunAsOf] = useState("");
  const [warnSource, setWarnSource] = useState<string | null>(null);
  // What the alert engine said about the last run's alert conditions, and viz's own last day.
  const [alertScan, setAlertScan] = useState<(AlertScanReport & { ownDate: string | null }) | null>(null);
  const [askingEngine, setAskingEngine] = useState(false);
  const timeZone = useTimeZone();
  const [pairsMetricA, setPairsMetricA] = useState("close");
  const [pairsMetricB, setPairsMetricB] = useState("close");
  const [pairsZWindow, setPairsZWindow] = useState(60);
  const [pairsBetaLookback, setPairsBetaLookback] = useState(52);
  const [pairsSpreadZWindow, setPairsSpreadZWindow] = useState(8);
  const [pairsOlsResidWindow, setPairsOlsResidWindow] = useState(52);
  const [pairsMinCorr, setPairsMinCorr] = useState(0.5);
  const [pairsMaxHalfLife, setPairsMaxHalfLife] = useState(500);
  const [pairsZFilter, setPairsZFilter] = useState<"all" | "extreme" | "mean_revert">("all");
  const [pairsResults, setPairsResults] = useState<any[]>([]);
  const [pairsHasRun, setPairsHasRun] = useState(false);
  const [pairsScanProgress, setPairsScanProgress] = useState<string | null>(null);
  const [pairsRel, setPairsRel] = useState<PairsRelCfg>(DEFAULT_PAIRS_REL);
  const [pairsMa, setPairsMa] = useState<PairsMaCfg>(DEFAULT_PAIRS_MA);
  // Extras request the current pairsResults were computed with (null = none).
  const [pairsRunExtras, setPairsRunExtras] = useState<ReturnType<typeof pairsExtrasRequest> | null>(null);
  const [pairsSort, setPairsSort] = useState<{ key: string; dir: "asc" | "desc" }>({ key: "absRawZ", dir: "desc" });

  const abortRef = useRef(false);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [saveName, setSaveName] = useState("");

  const qc = useQueryClient();

  // ── Saved presets ──
  const { data: savedPresets = [] } = useQuery<ScreenerPreset[]>({
    queryKey: ["/api/screener-presets"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/screener-presets");
      return res.json();
    },
  });

  const savePresetMut = useMutation({
    mutationFn: async (payload: { label: string; conditions: ScreenerCondition[] }) => {
      const res = await apiRequest("POST", "/api/screener-presets", payload);
      return res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/screener-presets"] });
      setSaveDialogOpen(false);
      setSaveName("");
    },
  });

  const deletePresetMut = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("POST", `/api/screener-presets/${id}/delete`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/screener-presets"] });
    },
  });

  function handleSavePreset() {
    const name = saveName.trim();
    if (!name || conditions.length === 0) return;
    // Strip runtime id from conditions before saving — we'll regenerate on load
    const cleaned = conditions.map(({ id, ...rest }) => rest);
    savePresetMut.mutate({ label: name, conditions: cleaned as any });
  }

  function loadPreset(preset: ScreenerPreset) {
    try {
      const parsed = JSON.parse(preset.conditions);
      if (!Array.isArray(parsed)) return;
      // Server presets keep their original JSON; migrating on every load is
      // safe because each load starts from that unstamped copy.
      const withIds = migrateConditionUnits(parsed).conditions.map((c: any) => ({ ...c, id: Math.random().toString(36).slice(2) }));
      setConditions(withIds);
      setResults([]);
      setHasRun(false);
    } catch { /* ignore bad JSON */ }
  }

  // ── Ticker list ──
  const { data: allTickers = [] } = useQuery<TickerMeta[]>({
    queryKey: ["/universe-tickers"],
    queryFn: getTickers,
  });

  // Country/Exchange geo filter, additive to the classification universe filter.
  const geo = useGeoFilter(allTickers, "screener-universe-geo");

  // Global swaps the universe filters for a group. Rows carry their listing.
  const group = useGroupScope(allTickers as ScopeRow[], "screener-scope");
  const onGlobal = group.source === "global";
  // A basket's outside names run on price; the group's filters apply to them too.
  const basketOutside = useBasketOutsiders(basketScope.members, allTickers, group.pool);
  // The universe under the live definition (app universe / group, basket, geo, outsiders).
  const liveScopedTickers = useMemo<(TickerMeta & { priceOnly?: boolean })[]>(() => {
    if (onGlobal) {
      const inBasket = (m: ScopeRow) => basketScope.inScope(m.ticker) || (!!m.fdsTicker && basketScope.inScope(m.fdsTicker));
      return [...group.rowsWithBasket(!!basketScope.members).filter(inBasket), ...inSelection(basketOutside, group.selection)].map(toListingRow) as any[];
    }
    let base = universeTickers
      ? allTickers.filter((t) => universeTickers.has(t.ticker))
      : allTickers;
    if (basketScope.members) base = base.filter((t) => basketScope.inScope(t.ticker));
    return [...geo.filterByGeo(base), ...geo.filterByGeo(basketOutside as any[]).map(toListingRow)] as any[];
  }, [allTickers, universeTickers, basketScope.members, basketScope.inScope, geo.filterByGeo, onGlobal, group.members, group.rowsWithBasket, group.selection, basketOutside]);
  // Broadest rows before any scope narrowing: a template's exact saved list picks from these.
  const scopePool = useMemo<(TickerMeta & { priceOnly?: boolean })[]>(
    () => (onGlobal
      ? [...group.pool, ...basketOutside].map(toListingRow)
      : [...allTickers, ...(basketOutside as any[]).map(toListingRow)]) as any[],
    [onGlobal, group.pool, basketOutside, allTickers],
  );
  // A template's exact saved list replaces the live definition (lib/universePin).
  const scopedTickers = useMemo(
    () => (universePin.exact ? universePin.pick(scopePool, (t) => t.ticker) : liveScopedTickers),
    [universePin.exact, universePin.pick, scopePool, liveScopedTickers],
  );
  const liveScopeTickerList = useMemo(() => liveScopedTickers.map((t) => t.ticker), [liveScopedTickers]);
  const scopePoolTickers = useMemo(() => scopePool.map((t) => t.ticker), [scopePool]);

  // "Pair Combo" mode: explicit leg set → all leg combinations (shared picker,
  // same as the optimizers). The mode previously had no render branch at all.
  const pairCombo = usePairComboPicker(
    scopedTickers.map((t) => t.ticker),
    screenMode === "pairCombo",
    "reit-viz:screener:paircombo",
    true,
  );

  // ── Per-column filters (lib/columnFilters) ──
  // Single-mode columns are dynamic: one value column per condition (key = condition
  // id, same as the sort key) + "<condId>-date" when the condition has a lookback,
  // + the RV columns when the RV filter is on.
  const singleFilterColumns = useMemo<FilterColumn<ScreenerResult>[]>(() => {
    const cols: FilterColumn<ScreenerResult>[] = [
      { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
      { key: "name", type: "text", label: "Name", get: (r) => r.name },
      { key: "sector", type: "cat", label: "Sector", get: (r) => r.sector || r.subsector || null },
    ];
    for (const cond of conditions) {
      const label = singleCondHeader(cond);
      cols.push(isAlertCondition(cond)
        ? { key: cond.id, type: "text", label, get: (r) => r.alertValues?.[cond.id] ?? null }
        : { key: cond.id, type: "num", label, get: (r) => r.values?.[cond.id] ?? null });
      if (hasMatchDate(cond)) {
        cols.push({ key: `${cond.id}-date`, type: "date", label: `${label}: last true on`, get: (r) => r.matchDates?.[cond.id] ?? null });
      }
    }
    if (rvFilter !== "all") {
      cols.push(
        { key: "rv_label", type: "cat", label: SINGLE_RV_COLS.rv_label.label, get: (r) => r.rv?.label ?? null },
        { key: "rv_prem_pct", type: "num", label: SINGLE_RV_COLS.rv_prem_pct.label, get: (r) => r.rv?.premPctile ?? null },
        { key: "rv_growth_pct", type: "num", label: SINGLE_RV_COLS.rv_growth_pct.label, get: (r) => r.rv?.growthPctile ?? null },
        { key: "rv_prem_gap", type: "num", label: SINGLE_RV_COLS.rv_prem_gap.label, get: (r) => r.rv?.premGap ?? null },
      );
    }
    return cols;
  }, [conditions, rvFilter]);
  const cf = useColumnFilters(singleFilterColumns, { persistKey: "screener" });

  // Pairs columns: one catalog (header, hover, filter label) for the table and the
  // column filters — lib/columns/pairStats. Rel / MA columns exist only when the
  // last run computed them. CSV headers stay as they were (CSV policy).
  const pairsColDefs = useMemo<PairsColDef[]>(() => {
    const zw = `${pairsZWindow}d`, zwLong = `${pairsZWindow} days`;
    const cols: PairsColDef[] = [
      { key: "pair", label: "Pair", align: "left", hint: { does: "Leg A / leg B. Click a row to open the pair on the Pairs page." }, type: "text", get: (r) => `${r.tickerA}/${r.tickerB}` },
      { key: "ratio", label: PS.ratioNow, hint: PSH.ratioNow(), type: "num", get: (r) => r.ratio },
      { key: "logRatio", label: PS.logRatioNow, hint: PSH.logRatioNow(), type: "num", get: (r) => r.logRatio },
      { key: "rawZ", label: PS.z("logRatio", zw), hint: PSH.z("logRatio", zwLong), type: "num", get: (r) => r.rawZ },
      { key: "absRawZ", label: PS.absZ("logRatio"), hint: { ...PSH.absZ("logRatio"), note: "The default sort." }, type: "num", get: (r) => (r.rawZ == null ? null : Math.abs(r.rawZ)) },
      { key: "spreadZ", label: PS.z("hedgedSpread", `${pairsSpreadZWindow}d`), hint: { ...PSH.z("hedgedSpread", `${pairsSpreadZWindow} days`), note: `β from a ${pairsBetaLookback}-day rolling regression of ln A on ln B.` }, type: "num", get: (r) => r.spreadZ },
      { key: "olsResidZ", label: PS.z("olsResid", `${pairsOlsResidWindow}d`), hint: PSH.z("olsResid", `${pairsOlsResidWindow} days`), type: "num", get: (r) => r.olsResidZ },
      { key: "correlation", label: PS.corr(zw), hint: PSH.corr(zwLong), type: "num", get: (r) => r.correlation },
      { key: "rollingBeta", label: PS.beta(zw), hint: PSH.beta(zwLong), type: "num", get: (r) => r.rollingBeta },
      { key: "rollingR2", label: PS.r2(zw), hint: PSH.r2(zwLong), type: "num", get: (r) => r.rollingR2 },
      { key: "betaAdjSpread", label: PS.hedgedSpread, hint: PSH.hedgedSpread(), type: "num", get: (r) => r.betaAdjSpread },
      { key: "halfLife", label: PS.halfLife("days"), hint: PSH.halfLife("days", "AR(1) fit on the log ratio over the full shared history (1:1 hedge). N/A = not mean-reverting."), type: "num", get: (r) => r.halfLife },
      { key: "dataPoints", label: PS.overlap("days"), hint: PSH.overlap("days"), type: "num", get: (r) => r.dataPoints },
    ];
    const rel = pairsRunExtras?.relMult;
    if (rel) {
      const win = rel.lookback ? `${Math.round(rel.lookback / 252)}Y` : "full history";
      cols.push(
        { key: "relZ", label: `z (relative ${rel.metric}, ${win})`, hint: { does: `z of the relative ${rel.metric} (A ÷ B) vs its ${win} window.`, read: "Below 0 = A cheap vs B on this multiple; above 0 = rich." }, type: "num", get: (r) => r.relZ },
        { key: "relPctile", label: `Relative ${rel.metric} %ile`, hint: { does: `Percentile of the relative ${rel.metric} (A ÷ B) within the same ${win} window (0–100).`, read: "Low = A at its cheapest vs B." }, type: "num", get: (r) => r.relPctile },
      );
    }
    const ma = pairsRunExtras?.maState;
    if (ma) {
      const on = ma.source === "rel" ? "relative multiple" : "screen";
      cols.push(
        { key: "maSlope", label: `${ma.maType}${ma.period} slope (bps/bar)`, hint: { does: `Slope of the ${ma.maType}${ma.period} now, in bps per bar, on the ${on} ratio A ÷ B.` }, type: "num", get: (r) => r.maSlope },
        { key: "maCurv", label: "Slope change (bps/bar²)", hint: { does: "Raw change in the MA slope over the last bar (bps/bar²).", note: "The ▲/▼ curvature state uses /ma-slope's hysteresis, so a small opposite reading inside the dead zone doesn't flip it." }, type: "num", get: (r) => r.maCurv },
        // MA State column (sort key maCurvBarsAgo) filters on the regime label.
        { key: "maCurvBarsAgo", label: "Slope regime · bars since", hint: { does: "Slope / curvature regime (last inflection) and the bars since it.", read: "Sorts by bars since the last curvature inflection." }, type: "cat",
          get: (r) => (r.maSlopeDir == null && r.maCurvDir == null ? null : `slope ${r.maSlopeDir ?? "?"} · curv ${r.maCurvDir ?? "?"}`) },
      );
    }
    return cols;
  }, [pairsRunExtras, pairsZWindow, pairsSpreadZWindow, pairsBetaLookback, pairsOlsResidWindow]);
  const pairsFilterColumns = useMemo<FilterColumn<any>[]>(
    () => pairsColDefs.map((c) => ({ key: c.key, type: c.type, label: c.label, get: c.get }) as FilterColumn<any>),
    [pairsColDefs],
  );
  const cfPairs = useColumnFilters(pairsFilterColumns, { persistKey: "screener-pairs" });

  // ── Workspace persistence ──
  const serialize = useCallback(() => ({
    conditions,
    groupScope: group.serialize(),
    results,
    hasRun,
    alertScan,
    sort,
    screenMode,
    pairsMetricA,
    pairsMetricB,
    pairsZWindow,
    pairsBetaLookback,
    pairsSpreadZWindow,
    pairsOlsResidWindow,
    pairsMinCorr,
    pairsMaxHalfLife,
    pairsZFilter,
    pairsResults: pairsResults.length > SAVE_ROWS ? [] : pairsResults,
    pairsHasRun,
    pairsSort,
    pairsRel,
    pairsMa,
    pairsRunExtras,
    colFilters: cf.filters,
    pairsColFilters: cfPairs.filters,
    asOf,
    universePin: universePin.serialize(),
  }), [universePin.serialize, asOf, conditions, results, hasRun, alertScan, sort, screenMode, pairsMetricA, pairsMetricB, pairsZWindow, pairsBetaLookback, pairsSpreadZWindow, pairsOlsResidWindow, pairsMinCorr, pairsMaxHalfLife, pairsZFilter, pairsResults, pairsHasRun, pairsSort, pairsRel, pairsMa, pairsRunExtras, cf.filters, cfPairs.filters]);

  const restore = useCallback((saved: any) => {
    if (!saved) return;
    // Units migration (workspace state + PagePresets templates both land here).
    const { conditions: restoredConditions, rescaledIds } =
      migrateConditionUnits(Array.isArray(saved.conditions) ? saved.conditions : []);
    if (restoredConditions.length > 0) setConditions(restoredConditions);
    // Saved result values of a migrated condition were in the old units too.
    const rescaleValues = (r: any) => {
      if (rescaledIds.size === 0 || !r?.values) return r;
      const values = { ...r.values };
      for (const id of rescaledIds) if (typeof values[id] === "number") values[id] = values[id] * 100;
      return { ...r, values };
    };

    // Remap result values/matchDates if condition IDs in results don't match
    // restored condition IDs (can happen after code updates or preset loads)
    if (Array.isArray(saved.results) && restoredConditions.length > 0) {
      const condIds = restoredConditions.map((c: any) => c.id);
      const remapped = saved.results.map((r: any) => {
        if (!r.values) return r;
        // Check if any current condition ID already exists in values
        const hasMatch = condIds.some((id: string) => r.values[id] !== undefined);
        if (hasMatch) return r; // IDs already align

        // Positional remap: old IDs → new IDs by position
        const oldKeys = Object.keys(r.values);
        const newValues: Record<string, number | null> = {};
        const newMatchDates: Record<string, string | null> = {};
        const newAlertValues: Record<string, string> = {};
        for (let i = 0; i < Math.min(oldKeys.length, condIds.length); i++) {
          newValues[condIds[i]] = r.values[oldKeys[i]];
          if (r.matchDates) newMatchDates[condIds[i]] = r.matchDates[oldKeys[i]];
          if (r.alertValues?.[oldKeys[i]]) newAlertValues[condIds[i]] = r.alertValues[oldKeys[i]];
        }
        return { ...r, values: newValues, matchDates: newMatchDates, alertValues: newAlertValues };
      });
      setResults(remapped.map(rescaleValues));
    } else if (Array.isArray(saved.results)) {
      setResults(saved.results.map(rescaleValues));
    }

    if (typeof saved.hasRun === "boolean") setHasRun(saved.hasRun);
    setAlertScan(saved.hasRun ? saved.alertScan ?? null : null);
    if (saved.sort) setSort(saved.sort);
    group.hydrate(saved.groupScope);
    if (saved.screenMode) setScreenMode(saved.screenMode);
    if (saved.pairsMetricA) setPairsMetricA(saved.pairsMetricA);
    if (saved.pairsMetricB) setPairsMetricB(saved.pairsMetricB);
    if (saved.pairsZWindow !== undefined) setPairsZWindow(saved.pairsZWindow);
    if (saved.pairsBetaLookback !== undefined) setPairsBetaLookback(saved.pairsBetaLookback);
    if (saved.pairsSpreadZWindow !== undefined) setPairsSpreadZWindow(saved.pairsSpreadZWindow);
    if (saved.pairsOlsResidWindow !== undefined) setPairsOlsResidWindow(saved.pairsOlsResidWindow);
    if (saved.pairsMinCorr !== undefined) setPairsMinCorr(saved.pairsMinCorr);
    if (saved.pairsMaxHalfLife !== undefined) setPairsMaxHalfLife(saved.pairsMaxHalfLife);
    if (saved.pairsZFilter) setPairsZFilter(saved.pairsZFilter);
    if (Array.isArray(saved.pairsResults)) setPairsResults(saved.pairsResults);
    if (typeof saved.pairsHasRun === "boolean") setPairsHasRun(saved.pairsHasRun);
    if (saved.pairsSort) setPairsSort(saved.pairsSort);
    if (saved.pairsRel && typeof saved.pairsRel === "object") setPairsRel({ ...DEFAULT_PAIRS_REL, ...saved.pairsRel });
    if (saved.pairsMa && typeof saved.pairsMa === "object") {
      const m = { ...DEFAULT_PAIRS_MA, ...saved.pairsMa };
      if (!MA_TYPES.includes(m.maType)) m.maType = DEFAULT_PAIRS_MA.maType;
      setPairsMa(m);
    }
    if (saved.pairsRunExtras !== undefined) setPairsRunExtras(saved.pairsRunExtras ?? null);
    if (saved.colFilters !== undefined) cf.setAll(saved.colFilters);
    if (saved.pairsColFilters !== undefined) cfPairs.setAll(saved.pairsColFilters);
    if (typeof saved.asOf === "string") { setAsOf(saved.asOf); setLastRunAsOf(saved.asOf); }
    if ("universePin" in saved) universePin.hydrate(saved.universePin);
  }, [cf.setAll, cfPairs.setAll, group.hydrate, universePin.hydrate]);

  useWorkspaceTab("screener", serialize, restore);
  // Alias entrance (/pair-screener): declared after the restore so it wins; re-runs per
  // entrance (the instance survives hash navigation between this page's routes).
  useEffect(() => { if (initialMode) setScreenMode(initialMode); }, [initialMode]);

  // ── Add / update / remove conditions ──
  function addCondition() {
    setConditions((prev) => [...prev, newCondition()]);
  }

  function updateCondition(id: string, updated: ScreenerCondition) {
    setConditions((prev) => prev.map((c) => (c.id === id ? updated : c)));
  }

  function removeCondition(id: string) {
    setConditions((prev) => {
      const next = prev.filter((c) => c.id !== id);
      return next.length === 0 ? [newCondition()] : next;
    });
  }

  // ── Run screen ──
  async function runScreen() {
    if (isScanning || conditions.length === 0) return;
    const problem = conditionsProblem(conditions, asOf || undefined);
    if (problem) {
      setScanError(problem);
      return;
    }
    const { own, alert } = splitConditions(conditions);

    setIsScanning(true);
    setAlertScan(null);
    setAskingEngine(false);
    setScanError(null);
    setResults([]);
    setHasRun(false);
    setLastRunConditions(null);
    setWarnSource(null);
    abortRef.current = false;

    // A price-only name can't satisfy a condition on data it doesn't have.
    const tickers = conditions.some(conditionNeedsWorkbook) ? scopedTickers.filter((t) => !t.priceOnly) : scopedTickers;
    const total = tickers.length;
    setScanProgress({ done: 0, total });

    // Compute scan-window banner when any condition uses preset lookback
    try {
      if (own.some((c) => (c.lookbackMode ?? "now") === "preset")) {
        const dates = cutDatesAsOf(await getTradingDates(), asOf || undefined);
        const end = dates[dates.length - 1];
        const presetDays =
          own.find((c) => (c.lookbackMode ?? "now") === "preset")?.lookbackPresetDays ?? 21;
        const startIdx = Math.max(0, dates.length - presetDays);
        const start = dates[startIdx];
        setWarnSource(`Scan window: ${start} to ${end}`);
      }
    } catch {}

    let matchedResults: ScreenerResult[] = [];
    const BATCH = own.length ? 20 : total;

    try {
      for (let b = 0; b < tickers.length; b += BATCH) {
        if (abortRef.current) break;
        const batch = tickers.slice(b, b + BATCH);

        const batchResults = await Promise.all(
          batch.map(async (ticker) => ({ ticker, ...(await screenTicker(ticker.ticker, own, asOf || undefined)) }))
        );

        for (const r of batchResults) {
          if (r.allPass) {
            matchedResults.push({
              ticker: r.ticker.ticker,
              name: r.ticker.name,
              sector: r.ticker.sector,
              subsector: r.ticker.subsector,
              priceOnly: r.ticker.priceOnly,
              values: r.values,
              matchDates: r.matchDates,
            });
          }
        }

        setScanProgress({ done: Math.min(b + BATCH, total), total });
      }

      // ── Alert conditions: the alert engine's answer about the names still left ──
      // Throws when it can't be reached: then nobody is listed.
      if (alert.length && matchedResults.length) {
        setAskingEngine(true);
        const { passed, report } = await screenAlertConditions(matchedResults.map((r) => r.ticker), alert, {
          isCancelled: () => abortRef.current,
          onProgress: (done, total) => setScanProgress({ done, total }),
        });
        matchedResults = matchedResults.flatMap((r) => {
          const p = passed.get(r.ticker);
          return p ? [{ ...r, matchDates: { ...r.matchDates, ...p.dates }, alertValues: p.values }] : [];
        });
        setAlertScan({ ...report, ownDate: own.length ? (await getTradingDates().catch(() => [] as string[])).at(-1) ?? null : null });
        setAskingEngine(false);
      }

      // ── Relative-Value verdict filter (applied after AND conditions) ──
      let finalResults = matchedResults;
      if (rvFilter !== "all" && matchedResults.length > 0 && !abortRef.current) {
        const prevWarn = warnSource;
        try {
          setWarnSource((w) => (w ? `${w} · Computing RV verdicts...` : "Computing RV verdicts..."));
          // Client-side: same peer-relative math as the P/D Screener
          // (`/api/rv-verdict-batch` is a server stub that returns []).
          const metaByTicker = new Map(scopedTickers.map((t) => [t.ticker, t]));
          const rvRows = await computeRvVerdictBatch(
            matchedResults.filter((r) => !r.priceOnly).map((r) => ({ ticker: r.ticker, peerClass: String((metaByTicker.get(r.ticker) as any)?.[rvDimension] ?? "") })),
            rvDimension,
            rvValMetric,
            rvGrowthMetric,
            rvBand,
            {
              concurrency: 4,
              isCancelled: () => abortRef.current,
              onProgress: (done, total) => setScanProgress({ done, total }),
              asOf: asOf || undefined,
            },
          );
          const rvMap = new Map<string, RvVerdict>();
          for (const v of rvRows) rvMap.set(v.ticker, v);
          const wantedLabel =
            rvFilter === "attractive" ? "Attractive" : rvFilter === "expensive" ? "Expensive" : "Neutral";
          finalResults = matchedResults
            .map((r) => ({ ...r, rv: rvMap.get(r.ticker) }))
            // No verdict exists for a price-only name, so it stays, blank.
            .filter((r) => r.priceOnly || (r.rv && r.rv.label === wantedLabel));
          setWarnSource(prevWarn);
        } catch (err: any) {
          setWarnSource(prevWarn);
          setScanError(`RV filter failed: ${err?.message ?? "unknown error"}. Showing all matches.`);
        }
      }

      setResults(finalResults);
      setHasRun(true);
      setLastRunConditions(JSON.parse(JSON.stringify(conditions)));
      setLastRunAsOf(asOf);
    } catch (err: any) {
      setScanError(err?.message ?? "Scan failed");
    } finally {
      setIsScanning(false);
      setScanProgress(null);
    }
  }

  function cancelScan() {
    abortRef.current = true;
  }

  // ── Load template ──
  function loadTemplate(tpl: ScreenerTemplate) {
    const newConds = tpl.conditions.map((c) => ({
      ...c,
      id: Math.random().toString(36).slice(2),
      unitsV: CONDITION_UNITS_VERSION, // built-in templates are in current units
    })) as ScreenerCondition[];
    setConditions(newConds);
    setResults([]);
    setHasRun(false);
  }

  // ── Run pairs screen ──
  async function runPairsScreen() {
    if (isScanning) return;
    setIsScanning(true);
    setPairsResults([]);
    setPairsHasRun(false);
    setScanError(null);
    setPairsScanProgress("Computing pairs...");

    try {
      const comboMode = screenMode === "pairCombo";
      const comboPairs = comboMode ? pairCombo.pairs : [];
      if (comboMode && comboPairs.length === 0) throw new Error("Pair Combo: add at least two legs (or a pair) first");
      const tickerList = comboMode
        ? Array.from(new Set(comboPairs.flatMap((p) => [p.tickerA.toUpperCase(), p.tickerB.toUpperCase()])))
        : scopedTickers.map(t => t.ticker);
      const totalPairs = comboMode ? comboPairs.length : (tickerList.length * (tickerList.length - 1)) / 2;
      setPairsScanProgress(`Analyzing ${totalPairs} pairs across ${tickerList.length} tickers...`);

      const extras = pairsExtrasRequest(pairsRel, pairsMa);
      // Past a few thousand pairs this goes as tiles, keeping only rows that pass.
      const want = comboMode ? new Set(comboPairs.flatMap((p) => [`${p.tickerA.toUpperCase()}/${p.tickerB.toUpperCase()}`, `${p.tickerB.toUpperCase()}/${p.tickerA.toUpperCase()}`])) : null;
      const passes = (r: any) => {
        if (want && !want.has(`${String(r.tickerA).toUpperCase()}/${String(r.tickerB).toUpperCase()}`)) return false;
        if (pairsMinCorr > 0 && !(Math.abs(r.correlation) >= pairsMinCorr)) return false;
        if (pairsMaxHalfLife < 9999 && !(r.halfLife !== null && r.halfLife <= pairsMaxHalfLife)) return false;
        if (pairsZFilter === "extreme" && !(Math.abs(r.rawZ) >= 1.5)) return false;
        if (pairsZFilter === "mean_revert" && !(Math.abs(r.rawZ) >= 1.5 && r.halfLife !== null && r.halfLife <= 300)) return false;
        return true;
      };
      const data = await fetchPairsScreen({
        tickers: tickerList,
        metricA: pairsMetricA,
        metricB: pairsMetricB,
        zWindow: pairsZWindow,
        betaLookback: pairsBetaLookback,
        spreadZWindow: pairsSpreadZWindow,
        olsResidWindow: pairsOlsResidWindow,
        ...extras,
        ...(asOf ? { asOf } : {}),
      }, {
        keep: passes,
        onProgress: (done, total) => setPairsScanProgress(`Analyzed ${done.toLocaleString()} of ${total.toLocaleString()} pairs across ${tickerList.length} tickers...`),
      });
      if (data.failedPairs > 0) setScanError(`${data.failedPairs.toLocaleString()} of ${totalPairs.toLocaleString()} pairs couldn't be screened: the server didn't answer. The rest are shown.`);

      // Apply filters
      const filtered = data.results.filter(passes);

      setPairsResults(filtered);
      setPairsRunExtras(extras);
      setPairsHasRun(true);
      setLastRunAsOf(asOf);
    } catch (err: any) {
      setScanError(err?.message ?? "Pairs scan failed");
    } finally {
      setIsScanning(false);
      setPairsScanProgress(null);
    }
  }

  // ── Pairs extras: live filters over the last run's rows ──
  const pairsExtrasStale = useMemo(
    () => pairsHasRun && JSON.stringify(pairsExtrasRequest(pairsRel, pairsMa)) !== JSON.stringify(pairsRunExtras ?? {}),
    [pairsHasRun, pairsRel, pairsMa, pairsRunExtras],
  );
  // Columns / filters only apply when the last run actually computed them.
  const pairsRelShown = !!pairsRunExtras?.relMult;
  const pairsMaShown = !!pairsRunExtras?.maState;
  const pairsRelFilterOn = pairsRel.enabled && pairsRelShown && (pairsRel.zMin != null || pairsRel.zMax != null);
  const pairsMaFilterOn = pairsMa.enabled && pairsMaShown && pairsMa.state !== "any";

  // ── Pairs live filters (Rel z band, MA state) → base rows for column filters ──
  const pairsBaseRows = useMemo(() => {
    let arr = pairsResults;
    if (pairsRelFilterOn) {
      arr = arr.filter((r: any) =>
        r.relZ != null
        && (pairsRel.zMin == null || r.relZ >= pairsRel.zMin)
        && (pairsRel.zMax == null || r.relZ <= pairsRel.zMax));
    }
    if (pairsMaFilterOn) arr = arr.filter((r: any) => pairMatchesMaState(r, pairsMa.state, pairsMa.within));
    return arr;
  }, [pairsResults, pairsRelFilterOn, pairsMaFilterOn, pairsRel.zMin, pairsRel.zMax, pairsMa.state, pairsMa.within]);
  const pairsFilteredRows = useMemo(() => cfPairs.apply(pairsBaseRows), [cfPairs.apply, pairsBaseRows]);

  // ── Pairs sorting ──
  const sortedPairsResults = useMemo(() => {
    const arr = [...pairsFilteredRows];
    arr.sort((a, b) => {
      let av: number, bv: number;
      const key = pairsSort.key;
      if (key === "absRawZ") {
        av = Math.abs(a.rawZ ?? 0); bv = Math.abs(b.rawZ ?? 0);
      } else if (key === "pair") {
        const cmp = a.tickerA.localeCompare(b.tickerA) || a.tickerB.localeCompare(b.tickerB);
        return pairsSort.dir === "asc" ? cmp : -cmp;
      } else {
        // Generic numeric sort for all other keys
        av = a[key] ?? (pairsSort.dir === "asc" ? 9999 : -9999);
        bv = b[key] ?? (pairsSort.dir === "asc" ? 9999 : -9999);
      }
      const cmp = av - bv;
      return pairsSort.dir === "asc" ? cmp : -cmp;
    });
    return arr;
  }, [pairsFilteredRows, pairsSort]);

  function togglePairsSort(key: string) {
    setPairsSort(prev =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "halfLife" ? "asc" : "desc" }
    );
  }

  // The metrics the open mode screens on, for the as-of dates.
  const asOfData = useValuationAsOf();
  const condMetrics = (cs: ScreenerCondition[]) => cs.filter((c) => !isAlertCondition(c)).flatMap((c) => [c.leftMetric, (c.sourceType ?? "metric") === "metric" ? null : c.sourceMetric2, c.rightType === "metric" ? c.rightMetric : null]);
  const shownMetrics = screenMode === "single" ? condMetrics(conditions) : [pairsMetricA, pairsMetricB, pairsRel.enabled ? pairsRel.metric : null];

  // ── Export pairs CSV ──
  function exportPairsCSV() {
    if (sortedPairsResults.length === 0) return;
    const relCols = pairsRelShown ? `,Rel ${pairsRunExtras!.relMult!.metric} Ratio,Rel Z,Rel Pctile` : "";
    const asOfCols = asOfCsvCols(asOfData, [pairsMetricA, pairsMetricB, pairsRelShown ? pairsRunExtras!.relMult!.metric : null]);
    const maCols = pairsMaShown ? ",MA Slope (bps/bar),MA Curvature,Slope Regime,Slope Inflection Bars Ago,Curvature Regime,Curvature Inflection Bars Ago" : "";
    const header = `Ticker A,Ticker B,Ratio,Log Ratio,Raw Z,Spread Z,OLS Resid Z,Correlation,Rolling Beta,Rolling R2,Beta-Adj Spread,Half-Life,Data Points${relCols}${maCols}${asOfCols.headers.map((h) => `,${h}`).join("")}`;
    const f = (v: any) => v !== null && v !== undefined ? v : "N/A";
    const lines = sortedPairsResults.map(r =>
      `${r.tickerA},${r.tickerB},${f(r.ratio)},${f(r.logRatio)},${f(r.rawZ)},${f(r.spreadZ)},${f(r.olsResidZ)},${f(r.correlation)},${f(r.rollingBeta)},${f(r.rollingR2)},${f(r.betaAdjSpread)},${f(r.halfLife)},${f(r.dataPoints)}`
      + (pairsRelShown ? `,${f(r.relRatio)},${f(r.relZ)},${f(r.relPctile)}` : "")
      + (pairsMaShown ? `,${f(r.maSlope)},${f(r.maCurv)},${f(r.maSlopeDir)},${f(r.maSlopeBarsAgo)},${f(r.maCurvDir)},${f(r.maCurvBarsAgo)}` : "")
      + asOfCols.row(`${r.tickerA}/${r.tickerB}`).map((d) => `,${d}`).join("")
    );
    const csv = [header, ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pairs_screen_${pairsMetricA}_${pairsMetricB}_z${pairsZWindow}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ── Sorting ──
  function toggleSort(key: SortKey) {
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "asc" }
    );
  }

  const filteredResults = useMemo(() => cf.apply(results), [cf.apply, results]);
  const sortedResults = useMemo(() => {
    const arr = [...filteredResults];
    arr.sort((a, b) => {
      let av: any;
      let bv: any;

      if (sort.key === "ticker") { av = a.ticker; bv = b.ticker; }
      else if (sort.key === "name") { av = a.name; bv = b.name; }
      else if (sort.key === "sector") { av = a.sector; bv = b.sector; }
      else if (sort.key === "rv_label") { av = a.rv?.label ?? ""; bv = b.rv?.label ?? ""; }
      else if (sort.key === "rv_prem_pct") { av = a.rv?.premPctile ?? -Infinity; bv = b.rv?.premPctile ?? -Infinity; }
      else if (sort.key === "rv_growth_pct") { av = a.rv?.growthPctile ?? -Infinity; bv = b.rv?.growthPctile ?? -Infinity; }
      else if (sort.key === "rv_prem_gap") { av = a.rv?.premGap ?? -Infinity; bv = b.rv?.premGap ?? -Infinity; }
      else if (sort.key.endsWith("-date")) {
        // "<conditionId>-date" → the condition's match date (ISO string sorts).
        const condId = sort.key.slice(0, -5);
        av = a.matchDates?.[condId] ?? "";
        bv = b.matchDates?.[condId] ?? "";
      }
      else if (conditions.some((c) => c.id === sort.key && isAlertCondition(c))) {
        av = a.alertValues?.[sort.key] ?? "";
        bv = b.alertValues?.[sort.key] ?? "";
      }
      else {
        // condition id → numeric value
        av = a.values[sort.key] ?? -Infinity;
        bv = b.values[sort.key] ?? -Infinity;
      }

      if (av === bv) return a.ticker.localeCompare(b.ticker);
      const cmp = typeof av === "string" ? av.localeCompare(bv) : av - bv;
      return sort.dir === "asc" ? cmp : -cmp;
    });
    return arr;
  }, [filteredResults, sort, conditions]);

  // ── Stale-results detection (filters changed since last run) ──
  const isStale = useMemo(() => {
    if (!hasRun || !lastRunConditions) return false;
    try {
      return asOf !== lastRunAsOf || JSON.stringify(conditions) !== JSON.stringify(lastRunConditions);
    } catch {
      return false;
    }
  }, [hasRun, conditions, lastRunConditions, asOf, lastRunAsOf]);

  // ── Export single-mode results to CSV ──
  function exportCsv() {
    const cols = lastRunConditions ?? conditions;
    const asOfCols = asOfCsvCols(asOfData, condMetrics(cols));
    const rows = sortedResults.map((row) => {
      const rec: Record<string, any> = {
        ticker: row.ticker,
        name: row.name,
        sector: row.sector,
      };
      cols.forEach((c) => {
        if (isAlertCondition(c)) {
          rec[conditionLabel(c)] = row.alertValues?.[c.id] ?? null;
          rec[`${conditionLabel(c)}: true on`] = row.matchDates?.[c.id] ?? null;
        } else rec[c.leftMetric] = row.values[c.id] ?? null;
      });
      if (rvFilter !== "all" && row.rv) {
        rec["RV Verdict"] = row.rv.label;
        rec["Prem Pctile"] = row.rv.premPctile ?? null;
        rec["Growth Pctile"] = row.rv.growthPctile ?? null;
        rec["Prem Gap %"] = row.rv.premGap ?? null;
        rec["Implied Prem %"] = row.rv.impliedPrem ?? null;
        rec["Today Prem %"] = row.rv.lastP ?? null;
        rec["Today Growth Diff (pp)"] = row.rv.lastG ?? null;
      }
      asOfCols.row(row.ticker).forEach((d, i) => { rec[asOfCols.headers[i]] = d; });
      return rec;
    });
    const header = Object.keys(rows[0] || {});
    const csv = [
      header.join(","),
      ...rows.map((r) => header.map((h) => `"${String(r[h] ?? "").replace(/"/g, '""')}"`).join(",")),
    ].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `screener_results_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  }

  // ── Sort icon ──
  function SortIcon({ colKey }: { colKey: SortKey }) {
    if (sort.key !== colKey)
      return <ArrowUpDown size={10} className="ml-0.5 text-muted-foreground dark:text-muted-foreground/85 inline" />;
    return sort.dir === "asc"
      ? <ArrowUp size={10} className="ml-0.5 text-primary inline" />
      : <ArrowDown size={10} className="ml-0.5 text-primary inline" />;
  }

  // ── Universe badge ──
  const universeLabel = isFiltered
    ? `${filteredCount} / ${totalCount} tickers`
    : `${totalCount} tickers`;

  // ── Column header helper ──
  function ColHeader({ label, sortKey }: { label: string; sortKey: SortKey }) {
    return (
      <th
        className="px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground cursor-pointer select-none hover:text-foreground whitespace-nowrap"
        onClick={() => toggleSort(sortKey)}
        data-testid={`th-${sortKey}`}
      >
        {label}
        <SortIcon colKey={sortKey} />
        <ColumnFilterButton cf={cf} columnKey={sortKey} rows={results} className="ml-0.5" />
      </th>
    );
  }

  // ── Pairs sort icon ──
  function PairsSortIcon({ colKey }: { colKey: string }) {
    if (pairsSort.key !== colKey)
      return <ArrowUpDown size={10} className="ml-0.5 text-muted-foreground dark:text-muted-foreground/85 inline" />;
    return pairsSort.dir === "asc"
      ? <ArrowUp size={10} className="ml-0.5 text-primary inline" />
      : <ArrowDown size={10} className="ml-0.5 text-primary inline" />;
  }

  return (
    <div className="flex flex-col h-full min-h-0 bg-background text-foreground">
      {/* ── Header bar ── */}
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-border shrink-0">
        <Filter size={14} className="text-muted-foreground" />
        <span className="text-sm font-semibold">Screener</span>

        {/* Mode toggle: Single / Pairs. Never shrinks (it clipped "Pair Combo" /
            "Cointegration"); the header row wraps instead. */}
        <div className="flex flex-shrink-0 rounded overflow-hidden border border-border/60 h-7 ml-2">
          <button
            onClick={() => setScreenMode("single")}
            className={`px-2.5 text-[10px] font-medium transition-colors flex items-center gap-1 ${
              screenMode === "single"
                ? "bg-primary text-primary-foreground"
                : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
            }`}
            data-testid="btn-mode-single"
          >
            <Filter size={10} />
            Single
          </button>
          <button
            onClick={() => setScreenMode("pairs")}
            className={`px-2.5 text-[10px] font-medium transition-colors flex items-center gap-1 ${
              screenMode === "pairs"
                ? "bg-primary text-primary-foreground"
                : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
            }`}
            data-testid="btn-mode-pairs"
          >
            <ArrowRightLeft size={10} />
            Pairs
          </button>
          <button
            onClick={() => setScreenMode("pairCombo")}
            className={`px-2.5 text-[10px] font-medium transition-colors flex items-center gap-1 ${
              screenMode === "pairCombo"
                ? "bg-primary text-primary-foreground"
                : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
            }`}
            data-testid="btn-mode-pairCombo"
          >
            <ArrowRightLeft size={10} />
            Pair Combo
          </button>
          <button
            onClick={() => setScreenMode("coint")}
            className={`px-2.5 text-[10px] font-medium transition-colors flex items-center gap-1 ${
              screenMode === "coint"
                ? "bg-primary text-primary-foreground"
                : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
            }`}
            title="Pairs cointegration screen (the former Pair Screener): OLS-residual / log-ratio stationarity, half-life, |z|, stability and walk-forward win rate over every pair of the scope"
            data-testid="btn-mode-coint"
          >
            <CointIcon size={10} />
            Cointegration
          </button>
        </div>

        {/* As-of replay (single + pairs modes; the Cointegration mode carries its own) */}
        {screenMode !== "coint" && (
        <label className="flex items-center gap-1 text-[10px] text-muted-foreground ml-1" title="As of: screen the data up to this date — single mode evaluates every condition on that day's prints (lookbacks end there), pairs modes compute every stat on the date axis cut there. Empty = latest. Nightly alerts can't take it.">
          As of
          <DateInput className="h-6 w-28 text-[11px] px-1" value={asOf} onChange={(v) => setAsOf(v || "")} data-testid="screener-asof" />
          {asOf && (<button type="button" className="hover:text-foreground" onClick={() => setAsOf("")} title="Back to latest" data-testid="screener-asof-clear">Latest</button>)}
        </label>
        )}

        {/* Load screens dropdown (single mode only) */}
        {screenMode === "single" && (
          <Popover>
            <PopoverTrigger asChild>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs px-2 gap-1"
                data-testid="btn-templates"
              >
                <FolderOpen size={12} />
                Load
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-80 p-0" align="start">
              {/* Saved presets */}
              {savedPresets.length > 0 && (
                <>
                  <div className="p-2 border-b border-border">
                    <span className="text-[11px] font-semibold text-primary uppercase tracking-wider">Saved Screens</span>
                  </div>
                  <div className="max-h-48 overflow-auto">
                    {savedPresets.map((preset) => {
                      let condCount = 0;
                      try { condCount = JSON.parse(preset.conditions).length; } catch {}
                      return (
                        <div
                          key={preset.id}
                          className="flex items-center gap-1 px-3 py-2 hover:bg-muted/30 transition-colors border-b border-border/20 last:border-0 group"
                        >
                          <button
                            onClick={() => loadPreset(preset)}
                            className="flex-1 text-left min-w-0"
                            data-testid={`btn-preset-${preset.id}`}
                          >
                            <div className="text-xs font-medium text-foreground truncate">{preset.label}</div>
                            <div className="text-[10px] text-muted-foreground mt-0.5">
                              {condCount} condition{condCount !== 1 ? "s" : ""}
                            </div>
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              deletePresetMut.mutate(preset.id);
                            }}
                            className="shrink-0 h-5 w-5 flex items-center justify-center rounded opacity-0 group-hover:opacity-100 hover:bg-destructive/20 text-muted-foreground hover:text-destructive transition-all"
                            data-testid={`btn-delete-preset-${preset.id}`}
                            title="Delete saved screen"
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
              {/* Built-in templates */}
              <div className="p-2 border-b border-border">
                <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">Built-in Templates</span>
              </div>
              <div className="max-h-48 overflow-auto">
                {SCREENER_TEMPLATES.map((tpl, i) => (
                  <button
                    key={i}
                    onClick={() => loadTemplate(tpl)}
                    className="w-full text-left px-3 py-2 hover:bg-muted/30 transition-colors border-b border-border/20 last:border-0"
                    data-testid={`btn-template-${i}`}
                  >
                    <div className="text-xs font-medium text-foreground">{tpl.name}</div>
                    <div className="text-[10px] text-muted-foreground mt-0.5">{tpl.description}</div>
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        )}

        {/* Save current screen (single mode only) */}
        {screenMode === "single" && (
          <Popover open={saveDialogOpen} onOpenChange={setSaveDialogOpen}>
            <PopoverTrigger asChild>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs px-2 gap-1"
                disabled={conditions.length === 0}
                data-testid="btn-save-screen"
              >
                <Save size={12} />
                Save
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-64 p-3" align="start">
              <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider mb-2">Save Current Screen</div>
              <div className="flex gap-1.5">
                <Input
                  value={saveName}
                  onChange={(e) => setSaveName(e.target.value)}
                  placeholder="Screen name…"
                  className="h-7 text-xs flex-1"
                  onKeyDown={(e) => { if (e.key === "Enter") handleSavePreset(); }}
                  autoFocus
                  data-testid="input-save-name"
                />
                <Button
                  size="sm"
                  className="h-7 text-xs px-3"
                  disabled={!saveName.trim() || savePresetMut.isPending}
                  onClick={handleSavePreset}
                  data-testid="btn-confirm-save"
                >
                  {savePresetMut.isPending ? "…" : "Save"}
                </Button>
              </div>
              <div className="text-[10px] text-muted-foreground mt-1.5">
                Saves {conditions.length} condition{conditions.length !== 1 ? "s" : ""}
              </div>
            </PopoverContent>
          </Popover>
        )}

        <div className="flex-1" />

        {/* RV verdict filter (single mode only) */}
        {screenMode === "single" && (
          <Popover>
            <PopoverTrigger asChild>
              <button
                className={`flex items-center gap-1 text-[10px] h-5 px-1.5 rounded border transition-colors ${
                  rvFilter !== "all"
                    ? rvFilter === "attractive"
                      ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-800 dark:text-emerald-400"
                      : rvFilter === "expensive"
                        ? "border-rose-500/50 bg-rose-500/10 text-rose-700 dark:text-rose-400"
                        : "border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-400"
                    : "border-border text-muted-foreground hover:text-foreground"
                }`}
                data-testid="btn-toggle-rv-filter"
                title="Filter results by Relative Value verdict (cross-sectional vs peer group)"
              >
                <Filter size={9} />
                RV:{" "}
                {rvFilter === "all"
                  ? "Off"
                  : rvFilter === "attractive"
                    ? "Attractive"
                    : rvFilter === "expensive"
                      ? "Expensive"
                      : "Neutral"}
                <ChevronDownIcon size={9} />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-72 p-3" align="end">
              <div className="text-xs font-semibold mb-2">RV Verdict Filter</div>
              <div className="text-[10px] text-muted-foreground mb-3 leading-relaxed">
                Cross-sectional value: combines today's premium-vs-peers percentile (conditional on growth) and growth percentile (conditional on premium). Applied AFTER your other conditions.
              </div>
              <div className="text-[10px] text-muted-foreground mb-1">Show only</div>
              <div className="flex gap-1 mb-3">
                {([
                  { key: "all", label: "Off" },
                  { key: "attractive", label: "Attractive" },
                  { key: "expensive", label: "Expensive" },
                  { key: "neutral", label: "Neutral" },
                ] as const).map((opt) => (
                  <button
                    key={opt.key}
                    onClick={() => setRvFilter(opt.key)}
                    className={`flex-1 text-[10px] h-6 rounded border transition-colors ${
                      rvFilter === opt.key
                        ? "border-primary/50 bg-primary/10 text-primary"
                        : "border-border text-muted-foreground hover:text-foreground"
                    }`}
                    data-testid={`btn-rv-filter-${opt.key}`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="border-t border-border pt-2 space-y-2">
                <div>
                  <div className="text-[10px] text-muted-foreground mb-1">Peer dimension</div>
                  <Select value={visibleClassKey(rvDimension, classTax)} onValueChange={setRvDimension}>
                    <SelectTrigger className="h-7 text-[11px]" data-testid="select-rv-dimension">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[...classTax.keys].reverse().map((k) => <SelectItem key={k} value={k}>{classTax.label(k)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <div className="text-[10px] text-muted-foreground mb-1">Valuation metric</div>
                  {/* Common multiples / yields pinned on top; every other
                      Valuation / Yields metric (parsed fundamentals included)
                      is searchable below. */}
                  <MetricPicker
                    value={rvValMetric}
                    onChange={setRvValMetric}
                    testId="select-rv-val"
                    include={inCategories(...VALUATION_CATEGORIES)}
                    frontGroups={RV_VAL_COMMON}
                    triggerClassName="h-7 text-[11px] w-full"
                  />
                </div>
                <div>
                  <div className="text-[10px] text-muted-foreground mb-1">Growth metric</div>
                  <MetricPicker
                    value={rvGrowthMetric}
                    onChange={setRvGrowthMetric}
                    testId="select-rv-growth"
                    include={(m, c) => c === "Growth" || (c === "Default" && /growth/i.test(m))}
                    frontGroups={RV_GROWTH_COMMON}
                    triggerClassName="h-7 text-[11px] w-full"
                  />
                </div>
                <div>
                  <div className="text-[10px] text-muted-foreground mb-1">
                    Conditional band: ±{rvBand.toFixed(2)}σ
                  </div>
                  <Select value={String(rvBand)} onValueChange={(v) => setRvBand(parseFloat(v))}>
                    <SelectTrigger className="h-7 text-[11px]" data-testid="select-rv-band">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="0.25">±0.25σ (tight)</SelectItem>
                      <SelectItem value="0.5">±0.50σ</SelectItem>
                      <SelectItem value="0.75">±0.75σ</SelectItem>
                      <SelectItem value="1">±1.00σ (wide)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </PopoverContent>
          </Popover>
        )}

        <PagePresets
          storageKey="reit-viz:screener:presets"
          label="Templates"
          testIdPrefix="screener-presets"
          capture={() => { const { results: _r, hasRun: _h, ...cfg } = serialize() as any; return cfg; }}
          apply={restore}
          universe={screenMode !== "coint" ? () => scopedTickers.map((t) => t.ticker) : undefined}
          pin={screenMode !== "coint" ? universePin : undefined}
        />
        {screenMode !== "coint" && <ValuationAsOfChip metrics={shownMetrics} tickers={scopedTickers.map((t) => t.ticker)} testId="screener-asof-chip" />}

        {/* Basket scope + universe filter toggle: the single / pairs modes' scope controls
            (the Cointegration mode carries its own scope row) */}
        {screenMode !== "coint" && <BasketScopeSelect scope={basketScope} />}
        {screenMode !== "coint" && <BasketPriceOnlyNote scope={basketScope} count={scopedTickers.filter((t) => t.priceOnly).length} />}

        {/* Universe filter toggle */}
        <button
          hidden={screenMode === "coint"}
          onClick={() => setShowUniverseFilter(!showUniverseFilter)}
          className={`flex items-center gap-1 text-[10px] h-5 px-1.5 rounded border transition-colors ${
            isFiltered
              ? "border-primary/50 bg-primary/10 text-primary"
              : "border-border text-muted-foreground hover:text-foreground"
          }`}
          data-testid="btn-toggle-universe"
        >
          <Globe size={9} />
          {universeLabel}
          <ChevronDownIcon size={9} className={`transition-transform ${showUniverseFilter ? "rotate-180" : ""}`} />
        </button>

        {/* Run / Cancel */}
        {isScanning ? (
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs px-3"
            onClick={cancelScan}
            data-testid="btn-cancel"
          >
            <X size={12} className="mr-1" />
            Cancel
          </Button>
        ) : screenMode === "single" ? (
          <>
          <Button
            size="sm"
            className="h-7 text-xs px-3 gap-1"
            onClick={runScreen}
            disabled={conditions.length === 0}
            data-testid="btn-run-screen"
          >
            <Play size={12} />
            Run Screen
          </Button>
          <AlertMeButton
            screenId="stock-screener"
            route="/screener"
            presetKey="reit-viz:screener:presets"
            defaultName={`Screener · ${conditions.map(conditionLabel).join(" ∧ ").slice(0, 80)}`}
            getSpec={() => {
              if (conditions.length === 0) return { error: "Add at least one condition." };
              const problem = conditionsProblem(conditions);
              if (problem) return { error: problem };
              // Same names the run takes: a workbook-only condition leaves price-only names out.
              const alertNames = conditions.some(conditionNeedsWorkbook) ? scopedTickers.filter((t) => !t.priceOnly) : scopedTickers;
              if (alertNames.length === 0) return { error: "Nothing in scope to screen." };
              if (asOf) return { error: "Clear the as-of date first — a nightly alert runs on each night's data." };
              return {
                spec: {
                  tickers: alertNames.map((t: any) => ({ ticker: t.ticker, [rvDimension]: t[rvDimension], ...(t.priceOnly ? { priceOnly: true } : {}) })),
                  conditions, labels: conditions.map(conditionLabel),
                  rv: rvFilter === "all" ? null : { filter: rvFilter, dimension: rvDimension, valMetric: rvValMetric, growthMetric: rvGrowthMetric, band: rvBand },
                },
                summary: `Every night: screen ${alertNames.length} names and report names that newly match all ${conditions.length} condition${conditions.length === 1 ? "" : "s"}${rvFilter === "all" ? "" : ` and are RV-${rvFilter}`}.`,
              };
            }}
            getConfig={() => { const { results: _r, hasRun: _h, ...cfg } = serialize() as any; return cfg; }}
            testIdPrefix="screener-alert"
          />
          </>
        ) : screenMode === "coint" ? null : (
          <Button
            size="sm"
            className="h-7 text-xs px-3 gap-1"
            onClick={runPairsScreen}
            data-testid="btn-run-pairs-screen"
          >
            <Play size={12} />
            Run Pairs Screen
          </Button>
        )}
      </div>

      {/* ═══════════════ UNIVERSE FILTER BAR ═══════════════ */}
      {showUniverseFilter && screenMode !== "coint" && (
        <div className="px-3 py-1.5 border-b border-border shrink-0 bg-muted/10 space-y-1">
          {onGlobal ? <GroupScopeControl scope={group} pairs={screenMode !== "single"} dailySessions={false} /> : <SourceToggle scope={group} />}
          {onGlobal && screenMode === "single" && (conditions.some(conditionNeedsWorkbook) || rvFilter !== "all") && (
            <div className="text-[10px] text-yellow-400" data-testid="screener-price-note">
              {conditions.some(conditionNeedsWorkbook)
                ? `${conditions.filter(conditionNeedsWorkbook).map(conditionLabel).join("; ")} needs workbook data, so only workbook names in this group can match. Use price conditions to screen the whole group.`
                : "Price-only names have no relative-value verdict, so they stay in the results with it blank."}
            </div>
          )}
          {onGlobal && screenMode !== "single" && !(isPriceField(pairsMetricA) && isPriceField(pairsMetricB)) && (
            <div className="text-[10px] text-yellow-400" data-testid="screener-pairs-price-note">Price-only names have no {pairsMetricA}, so they drop out of this screen. Use close to screen the whole group.</div>
          )}
          {!onGlobal && <ClassificationFilters
            filters={universeFilters}
            onFiltersChange={setUniverseFilters}
            search={universeSearch}
            onSearchChange={setUniverseSearch}
            manualTickers={universeManualTickers}
            onManualTickersChange={setUniverseManualTickers}
            filteredCount={filteredCount}
            totalCount={totalCount}
            testIdPrefix="screener-universe"
            extraFilters={geo.geoFilterUI}
          />}
        </div>
      )}

      {universePin.state && screenMode !== "coint" && (
        <div className="px-3 pt-1.5 shrink-0">
          <UniversePinBanner pin={universePin} liveTickers={liveScopeTickerList} available={scopePoolTickers} testIdPrefix="screener-pin" />
        </div>
      )}

      {/* ═══════════════ SINGLE MODE ═══════════════ */}
      {screenMode === "single" && (
        <>
          {/* ── Condition Builder ── */}
          <div className="px-3 pt-2 pb-2 border-b border-border shrink-0 bg-muted/5">
            <div className="flex flex-col gap-1.5">
              {conditions.map((cond, i) => (
                <ConditionRow
                  key={cond.id}
                  condition={cond}
                  index={i}
                  onChange={(updated) => updateCondition(cond.id, updated)}
                  onRemove={() => removeCondition(cond.id)}
                  tickers={allTickers}
                />
              ))}
            </div>

            {/* Add condition */}
            <button
              onClick={addCondition}
              className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
              data-testid="btn-add-condition"
            >
              <Plus size={12} />
              Add condition
            </button>
          </div>

          {/* ── Active condition summary ── */}
          {conditions.length > 0 && (
            <div className="px-3 py-1.5 border-b border-border/40 flex flex-wrap gap-1.5 items-center shrink-0">
              <span className="text-[10px] text-muted-foreground mr-0.5">Screening for:</span>
              {conditions.map((c) => (
                <Badge
                  key={c.id}
                  variant="secondary"
                  className="text-[10px] h-5 px-1.5 font-normal max-w-xs truncate"
                  title={conditionLabel(c)}
                >
                  {conditionLabel(c)}
                </Badge>
              ))}
            </div>
          )}

          {/* ── Scan progress ── */}
          {isScanning && scanProgress && (
            <div className="px-3 py-2 border-b border-border/40 shrink-0">
              <div className="flex items-center gap-2">
                <div className="flex-1 h-1 bg-muted rounded-full overflow-hidden">
                  <div
                    className="h-full bg-primary transition-all duration-300 rounded-full"
                    style={{ width: `${(scanProgress.done / scanProgress.total) * 100}%` }}
                  />
                </div>
                <span className="text-[10px] text-muted-foreground whitespace-nowrap">
                  {askingEngine ? "Asking the alert engine:" : "Scanning"} {scanProgress.done} of {scanProgress.total} tickers…
                </span>
              </div>
            </div>
          )}

          {/* ── Error ── */}
          {scanError && screenMode === "single" && (
            <div className="px-3 py-2 border-b border-destructive/30 flex items-center gap-2 text-xs text-destructive shrink-0">
              <AlertCircle size={13} />
              {scanError}
            </div>
          )}

          {/* ── Single Results ── */}
          <div className="flex-1 overflow-auto min-h-0">
            {!hasRun && !isScanning && (
              <div className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground">
                <div className="w-10 h-10 rounded-full bg-muted/30 flex items-center justify-center">
                  <Search size={18} className="text-muted-foreground dark:text-muted-foreground/85" />
                </div>
                <div className="text-center">
                  <p className="text-sm font-medium text-foreground/70">Define conditions and run the screen</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    All conditions are AND-ed. Use Lookback to find tickers where a condition was true at any point in a time window.
                  </p>
                </div>
                <Button
                  size="sm"
                  className="gap-1 text-xs mt-1"
                  onClick={runScreen}
                  data-testid="btn-run-empty-state"
                >
                  <Play size={12} />
                  Run Screen
                </Button>
              </div>
            )}

            {hasRun && !isScanning && (
              <div className="flex flex-col h-full min-h-0">
                {/* Results header */}
                <div className="px-3 py-1.5 border-b border-border/40 flex items-center gap-2 shrink-0 flex-wrap">
                  <span className="text-[11px] font-semibold text-foreground" data-testid="text-match-count">
                    {results.length} of {scopedTickers.length} tickers match
                  </span>
                  {results.length > 0 && (
                    <ChevronRight size={12} className="text-muted-foreground" />
                  )}
                  {results.length === 0 && (
                    <span className="text-[11px] text-muted-foreground">— no tickers pass all conditions</span>
                  )}
                  {warnSource && (
                    <span className="text-[10px] text-muted-foreground">{warnSource}</span>
                  )}
                  {isStale && (
                    <button
                      onClick={runScreen}
                      className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 text-amber-800 dark:text-amber-400 border border-amber-500/30 hover:bg-amber-500/25 transition-colors"
                      title="Filters have changed since the last run. Click to re-run."
                      data-testid="banner-stale-results"
                    >
                      <AlertCircle size={10} /> Filters changed — re-run
                    </button>
                  )}
                  {results.length > 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      className={`h-6 gap-1 text-[11px] ${isStale ? "" : "ml-auto"}`}
                      onClick={exportCsv}
                      data-testid="export-csv"
                    >
                      <Download className="w-3 h-3" />
                    </Button>
                  )}
                </div>

                <AlertScanNote report={alertScan} />
                <ColumnFilterBar cf={cf} shown={filteredResults.length} total={results.length} className="px-3 py-1 border-b border-border/40 shrink-0" />

                {results.length === 0 ? (
                  <div className="flex flex-col items-center justify-center flex-1 gap-2 text-muted-foreground">
                    <AlertCircle size={18} className="text-muted-foreground dark:text-muted-foreground/85" />
                    <p className="text-xs">No tickers matched all conditions. Try relaxing your criteria.</p>
                  </div>
                ) : (
                  <div className="overflow-auto flex-1 min-h-0">
                    <table className="w-full text-xs border-separate border-spacing-0">
                      <thead className="sticky top-0 z-20 bg-background [&_th]:bg-background">
                        <tr className="border-b border-border">
                          {ColHeader({ label: "Ticker", sortKey: "ticker" })}
                          {ColHeader({ label: "Name", sortKey: "name" })}
                          {ColHeader({ label: "Sector", sortKey: "sector" })}
                          {conditions.map((cond) => {
                            const hasLookback = hasMatchDate(cond);
                            const isAlert = isAlertCondition(cond);
                            return [
                              <th
                                key={cond.id}
                                className="px-2 py-1.5 text-right text-[10px] font-semibold tracking-wider text-muted-foreground align-bottom"
                                data-testid={`th-cond-${cond.id}`}
                              >
                                <ColHead col={cond.id} align="right" hintId="screener-col-cond" label={singleCondHeader(cond)} hint={singleCondHint(cond)}
                                  active={sort.key === cond.id} dir={sort.dir} onSort={() => toggleSort(cond.id)}
                                  filter={<>{!isAlert && <EvHeldMark metric={cond.leftMetric} />}<ColumnFilterButton cf={cf} columnKey={cond.id} rows={results} className="ml-0.5" /></>} />
                              </th>,
                              hasLookback && (
                                <th
                                  key={`${cond.id}-date`}
                                  className="px-2 py-1.5 text-right text-[10px] font-semibold tracking-wider text-muted-foreground align-bottom"
                                >
                                  <ColHead col={`${cond.id}-date`} align="right" hintId="screener-col-cond-date" label={isAlert ? "True on" : "Last true on"}
                                    hint={{ does: isAlert ? `The newest bar in the alert price database the condition was true on: ${conditionLabel(cond)}.` : `Most recent date in the lookback window on which the condition was true: ${conditionLabel(cond)}.` }}
                                    active={sort.key === `${cond.id}-date`} dir={sort.dir} onSort={() => toggleSort(`${cond.id}-date`)}
                                    filter={<ColumnFilterButton cf={cf} columnKey={`${cond.id}-date`} rows={results} className="ml-0.5" />} />
                                </th>
                              ),
                            ];
                          })}
                          {rvFilter !== "all" && (
                            <>
                              <th
                                className="px-2 py-1.5 text-right text-[10px] font-semibold tracking-wider text-muted-foreground align-bottom"
                                data-testid="th-rv-label"
                              >
                                <ColHead col="rv_label" align="right" hintId="screener-col-rv_label" label={SINGLE_RV_COLS.rv_label.label} hint={SINGLE_RV_COLS.rv_label.hint}
                                  active={sort.key === "rv_label"} dir={sort.dir} onSort={() => toggleSort("rv_label")}
                                  filter={<ColumnFilterButton cf={cf} columnKey="rv_label" rows={results} className="ml-0.5" />} />
                              </th>
                              <th
                                className="px-2 py-1.5 text-right text-[10px] font-semibold tracking-wider text-muted-foreground align-bottom"
                                data-testid="th-rv-prem-pct"
                              >
                                <ColHead col="rv_prem_pct" align="right" hintId="screener-col-rv_prem_pct" label={SINGLE_RV_COLS.rv_prem_pct.label} hint={SINGLE_RV_COLS.rv_prem_pct.hint}
                                  active={sort.key === "rv_prem_pct"} dir={sort.dir} onSort={() => toggleSort("rv_prem_pct")}
                                  filter={<ColumnFilterButton cf={cf} columnKey="rv_prem_pct" rows={results} className="ml-0.5" />} />
                              </th>
                              <th
                                className="px-2 py-1.5 text-right text-[10px] font-semibold tracking-wider text-muted-foreground align-bottom"
                                data-testid="th-rv-growth-pct"
                              >
                                <ColHead col="rv_growth_pct" align="right" hintId="screener-col-rv_growth_pct" label={SINGLE_RV_COLS.rv_growth_pct.label} hint={SINGLE_RV_COLS.rv_growth_pct.hint}
                                  active={sort.key === "rv_growth_pct"} dir={sort.dir} onSort={() => toggleSort("rv_growth_pct")}
                                  filter={<ColumnFilterButton cf={cf} columnKey="rv_growth_pct" rows={results} className="ml-0.5" />} />
                              </th>
                              <th
                                className="px-2 py-1.5 text-right text-[10px] font-semibold tracking-wider text-muted-foreground align-bottom"
                                data-testid="th-rv-prem-gap"
                              >
                                <ColHead col="rv_prem_gap" align="right" hintId="screener-col-rv_prem_gap" label={SINGLE_RV_COLS.rv_prem_gap.label} hint={SINGLE_RV_COLS.rv_prem_gap.hint}
                                  active={sort.key === "rv_prem_gap"} dir={sort.dir} onSort={() => toggleSort("rv_prem_gap")}
                                  filter={<ColumnFilterButton cf={cf} columnKey="rv_prem_gap" rows={results} className="ml-0.5" />} />
                              </th>
                            </>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {sortedResults.map((row, i) => (
                          <tr
                            key={row.ticker}
                            className={`border-b border-border/30 hover:bg-muted/20 transition-colors ${
                              i % 2 === 0 ? "" : "bg-muted/5"
                            }`}
                            data-testid={`row-ticker-${row.ticker}`}
                          >
                            {/* Ticker */}
                            <td className="px-2 py-1.5 whitespace-nowrap">
                              <span
                                role="link"
                                className="font-mono font-semibold text-primary hover:underline cursor-pointer"
                                data-testid={`link-ticker-${row.ticker}`}
                                title="Open in Charts — research view of the screened series"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const cfg = screenerChartConfig(conditions);
                                  if (!cfg.series) { navigateToTicker(row.ticker); return; }
                                  sendConfigToCharts({
                                    ticker: row.ticker,
                                    series: cfg.series,
                                    extraSeries: cfg.extraSeries,
                                    label: `Screen · ${conditions.length} condition${conditions.length === 1 ? "" : "s"}${lastRunAsOf ? ` @ ${lastRunAsOf}` : ""}`,
                                    source: "research:stock",
                                    indicators: cfg.indicators,
                                  });
                                }}
                              >
                                {row.ticker}
                              </span>
                              <CreateAlertButton prefill={screenerAlertPrefill(row.ticker, lastRunConditions ?? conditions)} className="ml-1.5" testId={`screener-create-alert-${row.ticker}`} />
                            </td>

                            {/* Name */}
                            <td
                              className="px-2 py-1.5 text-muted-foreground max-w-[180px] truncate"
                              title={row.name}
                              data-testid={`text-name-${row.ticker}`}
                            >
                              {row.name}
                            </td>

                            {/* Sector */}
                            <td
                              className="px-2 py-1.5 text-muted-foreground whitespace-nowrap"
                              data-testid={`text-sector-${row.ticker}`}
                            >
                              {row.sector || row.subsector || "—"}
                            </td>

                            {/* Per-condition left values + optional match date */}
                            {conditions.map((cond, ci) => {
                              let val = row.values[cond.id];
                              // Fallback: if val is undefined (not null), try positional lookup
                              if (val === undefined) {
                                const valKeys = Object.keys(row.values);
                                if (ci < valKeys.length) val = row.values[valKeys[ci]];
                              }
                              if (isAlertCondition(cond)) {
                                const text = row.alertValues?.[cond.id];
                                return [
                                  <td key={cond.id} className="px-2 py-1.5 text-right font-mono tabular-nums text-foreground max-w-[260px] truncate" title={text} data-testid={`val-${row.ticker}-${cond.id}`}>
                                    {text || "—"}
                                  </td>,
                                  <td key={`${cond.id}-date`} className="px-2 py-1.5 text-right font-mono tabular-nums text-muted-foreground text-[10px] whitespace-nowrap">
                                    {row.matchDates?.[cond.id] ? formatMatchDate(row.matchDates[cond.id], timeZone) : "—"}
                                  </td>,
                                ];
                              }
                              const display = fmtValue(val, cond);
                              const hasLookback = hasMatchDate(cond);
                              const matchDate = row.matchDates?.[cond.id];
                              return [
                                <td
                                  key={cond.id}
                                  className="px-2 py-1.5 text-right font-mono tabular-nums text-foreground"
                                  data-testid={`val-${row.ticker}-${cond.id}`}
                                  title={hasLookback || val == null ? undefined : valuationTitle(asOfData, row.ticker, cond.leftMetric)}
                                >
                                  {display}
                                  {/* parsed fundamental read "now": name the print's period */}
                                  {!hasLookback && (cond.sourceType ?? "metric") === "metric" && !cond.leftIndicator && val != null && (
                                    <PeriodChip period={periodLabelFor(fundPeriods, cond.leftMetric, null, null, row.ticker)} className="ml-1" testId={`screen-period-${row.ticker}-${cond.id}`} />
                                  )}
                                </td>,
                                hasLookback && (
                                  <td
                                    key={`${cond.id}-date`}
                                    className="px-2 py-1.5 text-right font-mono tabular-nums text-muted-foreground text-[10px]"
                                  >
                                    {matchDate ?? "—"}
                                  </td>
                                ),
                              ];
                            })}

                            {/* RV verdict cells */}
                            {rvFilter !== "all" && (
                              <>
                                <td
                                  className="px-2 py-1.5 whitespace-nowrap"
                                  data-testid={`rv-label-${row.ticker}`}
                                >
                                  {row.rv ? (
                                    <span
                                      className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                        row.rv.label === "Attractive"
                                          ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-400 border border-emerald-500/30"
                                          : row.rv.label === "Expensive"
                                            ? "bg-rose-500/15 text-rose-800 dark:text-rose-400 border border-rose-500/30"
                                            : "bg-amber-500/15 text-amber-800 dark:text-amber-400 border border-amber-500/30"
                                      }`}
                                      title={row.rv.rationale || ""}
                                    >
                                      {row.rv.label}
                                    </span>
                                  ) : (
                                    <span className="text-muted-foreground text-[10px]">—</span>
                                  )}
                                </td>
                                <td
                                  className="px-2 py-1.5 text-right font-mono tabular-nums text-foreground"
                                  data-testid={`rv-prem-pct-${row.ticker}`}
                                >
                                  {row.rv?.premPctile != null ? row.rv.premPctile.toFixed(0) : "—"}
                                </td>
                                <td
                                  className="px-2 py-1.5 text-right font-mono tabular-nums text-foreground"
                                  data-testid={`rv-growth-pct-${row.ticker}`}
                                >
                                  {row.rv?.growthPctile != null ? row.rv.growthPctile.toFixed(0) : "—"}
                                </td>
                                <td
                                  className="px-2 py-1.5 text-right font-mono tabular-nums text-foreground"
                                  data-testid={`rv-prem-gap-${row.ticker}`}
                                >
                                  {row.rv?.premGap != null
                                    ? `${row.rv.premGap > 0 ? "+" : ""}${row.rv.premGap.toFixed(1)}pp`
                                    : "—"}
                                </td>
                              </>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}

      {/* ═══════════════ PAIRS MODE ═══════════════ */}
      {(screenMode === "pairs" || screenMode === "pairCombo") && (
        <>
          {screenMode === "pairCombo" && (
            <div className="px-3 pt-2 pb-2 border-b border-border shrink-0 bg-muted/5" data-testid="screener-paircombo">
              <div className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider mb-1">
                Pair legs · {pairCombo.pairs.length} pair{pairCombo.pairs.length === 1 ? "" : "s"}{pairCombo.capped ? " (capped)" : ""}
              </div>
              {pairCombo.ui}
              {onGlobal && scopedTickers.length > 0 && (
                <AddGroupButton count={scopedTickers.length} onAdd={() => pairCombo.addLegs(scopedTickers.map((t) => t.ticker))} testId="screener-combo-add-group" />
              )}
            </div>
          )}
          {/* ── Pairs Controls ── */}
          <div className="px-3 pt-2 pb-2 border-b border-border shrink-0 bg-muted/5">
            {/* Row 1: Metrics + Z-Window */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Metric A</span>
                <MetricPicker value={pairsMetricA} onChange={setPairsMetricA} testId="select-metric-pair-a" triggerClassName={COND_METRIC_TRIGGER} triggerStyle={{ width: 138 }} />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Metric B</span>
                <MetricPicker value={pairsMetricB} onChange={setPairsMetricB} testId="select-metric-pair-b" triggerClassName={COND_METRIC_TRIGGER} triggerStyle={{ width: 138 }} />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Z-Window</span>
                <div className="flex rounded overflow-hidden border border-border/60 h-7">
                  {[20, 60, 120, 250].map((w) => (
                    <button
                      key={w}
                      onClick={() => setPairsZWindow(w)}
                      className={`px-2 text-[10px] font-medium transition-colors ${
                        pairsZWindow === w
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
                      }`}
                      data-testid={`btn-pairs-z-${w}`}
                    >
                      {w}d
                    </button>
                  ))}
                </div>
                <Input
                  type="number" min={5} max={2000}
                  value={pairsZWindow}
                  onChange={(e) => setPairsZWindow(Math.max(5, parseInt(e.target.value) || 60))}
                  className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
                  data-testid="input-pairs-z-window"
                />
              </div>
            </div>
            {/* Row 2: Spread Z / OLS params + filters */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mt-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">β Lookback</span>
                <Input
                  type="number" min={5} max={2000}
                  value={pairsBetaLookback}
                  onChange={(e) => setPairsBetaLookback(Math.max(5, parseInt(e.target.value) || 52))}
                  className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
                  data-testid="input-pairs-beta-lookback"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Spread Z Win</span>
                <Input
                  type="number" min={2} max={500}
                  value={pairsSpreadZWindow}
                  onChange={(e) => setPairsSpreadZWindow(Math.max(2, parseInt(e.target.value) || 8))}
                  className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
                  data-testid="input-pairs-spread-z-window"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">OLS Win</span>
                <Input
                  type="number" min={5} max={2000}
                  value={pairsOlsResidWindow}
                  onChange={(e) => setPairsOlsResidWindow(Math.max(5, parseInt(e.target.value) || 52))}
                  className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
                  data-testid="input-pairs-ols-window"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Min Corr</span>
                <Input
                  type="number" step={0.05} min={0} max={1}
                  value={pairsMinCorr}
                  onChange={(e) => setPairsMinCorr(Math.max(0, Math.min(1, parseFloat(e.target.value) || 0)))}
                  className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
                  data-testid="input-pairs-min-corr"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Max HL</span>
                <Input
                  type="number" min={1} max={9999}
                  value={pairsMaxHalfLife}
                  onChange={(e) => setPairsMaxHalfLife(Math.max(1, parseInt(e.target.value) || 500))}
                  className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
                  data-testid="input-pairs-max-half-life"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Filter</span>
                <div className="flex rounded overflow-hidden border border-border/60 h-7">
                  {(["all", "extreme", "mean_revert"] as const).map((f) => (
                    <button
                      key={f}
                      onClick={() => setPairsZFilter(f)}
                      className={`px-2 text-[10px] font-medium transition-colors ${
                        pairsZFilter === f
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
                      }`}
                      data-testid={`btn-pairs-filter-${f}`}
                    >
                      {f === "all" ? "All" : f === "extreme" ? "|Z| ≥ 1.5" : "Mean Revert"}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            {/* Row 3: Relative multiple z band */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mt-2" data-testid="pairs-rel-controls">
              <label
                className="flex items-center gap-1.5 cursor-pointer"
                title="Z-score of log(multiple A ÷ multiple B) vs its own trailing window — e.g. P/FFO relative multiple ≤ −2σ"
              >
                <input
                  type="checkbox"
                  checked={pairsRel.enabled}
                  onChange={(e) => setPairsRel((c) => ({ ...c, enabled: e.target.checked }))}
                  data-testid="chk-pairs-rel"
                />
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Rel Multiple</span>
              </label>
              <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 ${pairsRel.enabled ? "" : "opacity-40 pointer-events-none"}`}>
                <MetricPicker value={pairsRel.metric} onChange={(v) => setPairsRel((c) => ({ ...c, metric: v }))} testId="select-metric-relmult" triggerClassName={COND_METRIC_TRIGGER} triggerStyle={{ width: 138 }} />
                <div className="flex rounded overflow-hidden border border-border/60 h-7" title="History window the relative multiple is z-scored against">
                  {REL_LOOKBACKS.map((lb) => (
                    <button
                      key={lb.value}
                      onClick={() => setPairsRel((c) => ({ ...c, lookback: lb.value }))}
                      className={`px-2 text-[10px] font-medium transition-colors ${
                        pairsRel.lookback === lb.value ? "bg-primary text-primary-foreground" : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
                      }`}
                      data-testid={`btn-pairs-rel-lb-${lb.value}`}
                    >
                      {lb.label}
                    </button>
                  ))}
                </div>
                <div className="flex rounded overflow-hidden border border-border/60 h-7">
                  {(["cheapFirst", "asis"] as const).map((o) => (
                    <button
                      key={o}
                      onClick={() => setPairsRel((c) => ({
                        ...c, orient: o,
                        // A signed-positive band can't match once every pair is oriented cheap-leg-first.
                        ...(o === "cheapFirst" && ((c.zMin ?? -Infinity) > 0) ? { zMin: null, zMax: -2 } : {}),
                      }))}
                      className={`px-2 text-[10px] font-medium transition-colors ${
                        pairsRel.orient === o ? "bg-primary text-primary-foreground" : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
                      }`}
                      title={o === "cheapFirst"
                        ? "Orient every pair so A is the relatively cheap leg (z ≤ 0) — each unordered pair is checked both ways"
                        : "Keep the screen's A/B order — z is signed for A÷B"}
                      data-testid={`btn-pairs-rel-orient-${o}`}
                    >
                      {o === "cheapFirst" ? "Cheap leg = A" : "As listed"}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Z Band</span>
                  <div className="flex rounded overflow-hidden border border-border/60 h-7">
                    {REL_BANDS.filter((b) => !b.asisOnly || pairsRel.orient === "asis").map((b) => {
                      const on = pairsRel.zMin === b.zMin && pairsRel.zMax === b.zMax;
                      return (
                        <button
                          key={b.label}
                          onClick={() => setPairsRel((c) => ({ ...c, zMin: b.zMin, zMax: b.zMax }))}
                          className={`px-2 text-[10px] font-medium transition-colors ${
                            on ? "bg-primary text-primary-foreground" : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
                          }`}
                          data-testid={`btn-pairs-rel-band-${b.label}`}
                        >
                          {b.label}
                        </button>
                      );
                    })}
                  </div>
                  <Input
                    type="number" step={0.1}
                    value={pairsRel.zMin ?? ""}
                    placeholder="min"
                    onChange={(e) => { const v = parseFloat(e.target.value); setPairsRel((c) => ({ ...c, zMin: Number.isFinite(v) ? v : null })); }}
                    className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
                    title="Minimum z (blank = open)"
                    data-testid="input-pairs-rel-zmin"
                  />
                  <span className="text-[10px] text-muted-foreground">to</span>
                  <Input
                    type="number" step={0.1}
                    value={pairsRel.zMax ?? ""}
                    placeholder="max"
                    onChange={(e) => { const v = parseFloat(e.target.value); setPairsRel((c) => ({ ...c, zMax: Number.isFinite(v) ? v : null })); }}
                    className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
                    title="Maximum z (blank = open)"
                    data-testid="input-pairs-rel-zmax"
                  />
                </div>
              </div>
            </div>
            {/* Row 4: MA slope / curvature state */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mt-2" data-testid="pairs-ma-controls">
              <label
                className="flex items-center gap-1.5 cursor-pointer"
                title="MA slope inflection engine (same as /ma-slope) run on each pair's ratio"
              >
                <input
                  type="checkbox"
                  checked={pairsMa.enabled}
                  onChange={(e) => setPairsMa((c) => ({ ...c, enabled: e.target.checked }))}
                  data-testid="chk-pairs-ma"
                />
                <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">MA Slope</span>
              </label>
              <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 ${pairsMa.enabled ? "" : "opacity-40 pointer-events-none"}`}>
                <div className="flex rounded overflow-hidden border border-border/60 h-7">
                  {(["screen", "rel"] as const).map((src) => (
                    <button
                      key={src}
                      onClick={() => setPairsMa((c) => ({ ...c, source: src }))}
                      className={`px-2 text-[10px] font-medium transition-colors ${
                        pairsMa.source === src ? "bg-primary text-primary-foreground" : "bg-muted/20 text-muted-foreground hover:bg-muted/40"
                      }`}
                      title={src === "screen"
                        ? `MA on the screen ratio (${pairsMetricA}${pairsMetricA !== pairsMetricB ? ` ÷ ${pairsMetricB}` : ""} of A ÷ B)`
                        : `MA on the relative multiple ratio (${pairsRel.metric} A ÷ B)`}
                      data-testid={`btn-pairs-ma-src-${src}`}
                    >
                      {src === "screen" ? "Screen ratio" : "Rel multiple"}
                    </button>
                  ))}
                </div>
                <Select value={pairsMa.maType} onValueChange={(v) => setPairsMa((c) => ({ ...c, maType: v as MaType }))}>
                  <SelectTrigger className="h-7 w-[76px] text-[11px] bg-muted/20 border-border" data-testid="select-pairs-ma-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="text-xs">
                    {MA_TYPES.map((t) => <SelectItem key={t} value={t} className="text-xs">{t}</SelectItem>)}
                  </SelectContent>
                </Select>
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Period</span>
                  <Input
                    type="number" min={2} max={500}
                    value={pairsMa.period}
                    onChange={(e) => setPairsMa((c) => ({ ...c, period: Math.max(2, Math.min(500, parseInt(e.target.value) || 20)) }))}
                    className="h-7 w-14 text-[11px] bg-muted/20 border-border text-center px-1"
                    data-testid="input-pairs-ma-period"
                  />
                </div>
                <div className="flex items-center gap-1.5" title="Bars the slope difference spans (L). Larger = smoother slope and a steadier curvature state (short L flips curvature every few bars on daily ratios)">
                  <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">Slope L</span>
                  <Input
                    type="number" min={1} max={50}
                    value={pairsMa.slopeLookback}
                    onChange={(e) => setPairsMa((c) => ({ ...c, slopeLookback: Math.max(1, Math.min(50, parseInt(e.target.value) || 10)) }))}
                    className="h-7 w-12 text-[11px] bg-muted/20 border-border text-center px-1"
                    data-testid="input-pairs-ma-slope-lb"
                  />
                </div>
                <Select value={pairsMa.state} onValueChange={(v) => setPairsMa((c) => ({ ...c, state: v as PairsMaState }))}>
                  <SelectTrigger className="h-7 w-[190px] text-[11px] bg-muted/20 border-border" data-testid="select-pairs-ma-state">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="text-xs">
                    {MA_STATE_OPTS.map((o) => (
                      <SelectItem key={o.key} value={o.key} className="text-xs" title={o.tip}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {pairsMa.state.includes("Turn") && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">N</span>
                    <Input
                      type="number" min={0} max={250}
                      value={pairsMa.within}
                      onChange={(e) => setPairsMa((c) => ({ ...c, within: Math.max(0, parseInt(e.target.value) || 0) }))}
                      className="h-7 w-12 text-[11px] bg-muted/20 border-border text-center px-1"
                      data-testid="input-pairs-ma-within"
                    />
                  </div>
                )}
              </div>
            </div>
            {pairsExtrasStale && (
              <div className="mt-2 text-[10px] text-amber-400" data-testid="pairs-extras-stale">
                Rel Multiple / MA Slope settings changed since the last run — re-run the pairs screen to recompute. (Z band, MA state and N re-filter live.)
              </div>
            )}
          </div>

          {/* ── Pairs progress ── */}
          {isScanning && pairsScanProgress && (
            <div className="px-3 py-2 border-b border-border/40 shrink-0">
              <div className="flex items-center gap-2">
                <div className="animate-spin h-3 w-3 border-2 border-primary border-t-transparent rounded-full" />
                <span className="text-[10px] text-muted-foreground">{pairsScanProgress}</span>
              </div>
            </div>
          )}

          {/* ── Error ── */}
          {scanError && screenMode === "pairs" && (
            <div className="px-3 py-2 border-b border-destructive/30 flex items-center gap-2 text-xs text-destructive shrink-0">
              <AlertCircle size={13} />
              {scanError}
            </div>
          )}

          {/* ── Pairs Results ── */}
          <div className="flex-1 overflow-auto min-h-0">
            {!pairsHasRun && !isScanning && (
              <div className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground">
                <div className="w-10 h-10 rounded-full bg-muted/30 flex items-center justify-center">
                  <ArrowRightLeft size={18} className="text-muted-foreground dark:text-muted-foreground/85" />
                </div>
                <div className="text-center">
                  <p className="text-sm font-medium text-foreground/70">Pairs screening</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Ratio, log-ratio z, β-hedged spread z, regression residual z, return correlation, beta, fit R², half-life
                  </p>
                </div>
                <Button
                  size="sm"
                  className="gap-1 text-xs mt-1"
                  onClick={runPairsScreen}
                  data-testid="btn-run-pairs-empty-state"
                >
                  <Play size={12} />
                  Run Pairs Screen
                </Button>
              </div>
            )}

            {pairsHasRun && !isScanning && (
              <div className="flex flex-col h-full min-h-0">
                {/* Pairs results header */}
                <div className="px-3 py-1.5 border-b border-border/40 flex items-center gap-2 shrink-0">
                  <span className="text-[11px] font-semibold text-foreground" data-testid="text-pairs-count">
                    {sortedPairsResults.length} pairs
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    ({pairsMetricA}{pairsMetricA !== pairsMetricB ? ` / ${pairsMetricB}` : ""}, z{pairsZWindow}d, β{pairsBetaLookback}d)
                  </span>
                  {(pairsRelFilterOn || pairsMaFilterOn) && (
                    <span className="text-[10px] text-primary" data-testid="text-pairs-extras-filter">
                      {pairsRelFilterOn && `rel ${pairsRunExtras!.relMult!.metric} z ${
                        pairsRel.zMin != null && pairsRel.zMax != null ? `${pairsRel.zMin} to ${pairsRel.zMax}`
                          : pairsRel.zMax != null ? `≤ ${pairsRel.zMax}` : `≥ ${pairsRel.zMin}`
                      }`}
                      {pairsRelFilterOn && pairsMaFilterOn && " · "}
                      {pairsMaFilterOn && `${pairsRunExtras!.maState!.maType}${pairsRunExtras!.maState!.period}: ${
                        MA_STATE_OPTS.find((o) => o.key === pairsMa.state)?.label.replace("N bars", `${pairsMa.within} bars`)
                      }`}
                      {` (of ${pairsResults.length})`}
                    </span>
                  )}
                  <div className="flex-1" />
                  {sortedPairsResults.length > 0 && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 text-[10px] px-2 gap-1"
                      onClick={exportPairsCSV}
                      data-testid="btn-export-pairs-csv"
                    >
                      <Download size={10} />
                      CSV
                    </Button>
                  )}
                </div>

                <ColumnFilterBar cf={cfPairs} shown={pairsFilteredRows.length} total={pairsBaseRows.length} className="px-3 py-1 border-b border-border/40 shrink-0" />

                {pairsBaseRows.length === 0 ? (
                  <div className="flex flex-col items-center justify-center flex-1 gap-2 text-muted-foreground">
                    <AlertCircle size={18} className="text-muted-foreground dark:text-muted-foreground/85" />
                    <p className="text-xs">No pairs matched the current filters. Try relaxing correlation or half-life thresholds.</p>
                  </div>
                ) : (
                  <div className="overflow-auto flex-1 min-h-0">
                    <table className="w-full text-xs border-separate border-spacing-0">
                      <thead className="sticky top-0 z-20 bg-background [&_th]:bg-background">
                        <tr className="border-b border-border">
                          {pairsColDefs.map((col) => (
                            <th
                              key={col.key}
                              className={`px-1.5 py-1.5 text-[10px] font-semibold align-bottom text-muted-foreground cursor-pointer select-none hover:text-foreground whitespace-nowrap ${
                                col.align === "left" ? "text-left" : "text-right"
                              }`}
                              onClick={() => togglePairsSort(col.key)}
                              data-testid={`th-${col.key}`}
                            >
                              <ColHead col={col.key} label={col.label} hint={col.hint} hintId={`screener-pairs-col-${col.key}`} align={col.align === "left" ? "left" : "right"} />{" "}<PairsSortIcon colKey={col.key} />
                              <ColumnFilterButton cf={cfPairs} columnKey={col.key} rows={pairsBaseRows} className="ml-0.5" />
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {sortedPairsResults.map((row: any, i: number) => {
                          const zColor = (v: number | null) => {
                            if (v === null) return "text-muted-foreground";
                            const abs = Math.abs(v);
                            return abs >= 2 ? "text-red-400" : abs >= 1.5 ? "text-amber-400" : "text-foreground";
                          };
                          const fmt = (v: any, d: number = 2) => v !== null && v !== undefined ? Number(v).toFixed(d) : "—";
                          return (
                            <tr
                              key={`${row.tickerA}-${row.tickerB}`}
                              className={`border-b border-border/30 hover:bg-muted/20 transition-colors cursor-pointer ${
                                i % 2 === 0 ? "" : "bg-muted/5"
                              }`}
                              data-testid={`row-pair-${row.tickerA}-${row.tickerB}`}
                              title="Open in Pairs"
                              onClick={() => navigateToPairs(String(row.tickerA).toUpperCase(), String(row.tickerB).toUpperCase(), pairsMetricA === pairsMetricB ? pairsMetricA : undefined, lastRunAsOf ? { anchorDate: lastRunAsOf } : undefined)}
                            >
                              <td className="px-1.5 py-1.5 whitespace-nowrap">
                                <span className="font-mono font-semibold text-primary">{row.tickerA}</span>
                                <span className="text-muted-foreground mx-0.5">/</span>
                                <span className="font-mono font-semibold text-primary">{row.tickerB}</span>
                                <OpenInChartsButton ticker={`${String(row.tickerA).toUpperCase()}/${String(row.tickerB).toUpperCase()}`} source="Pairs Screen" className="ml-1.5"
                                  testId={`pairs-open-charts-${row.tickerA}-${row.tickerB}`} />
                              </td>
                              <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">{fmt(row.ratio, 3)}</td>
                              <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">{fmt(row.logRatio, 4)}</td>
                              <td className={`px-1.5 py-1.5 text-right font-mono tabular-nums ${zColor(row.rawZ)}`}>{fmt(row.rawZ)}</td>
                              <td className={`px-1.5 py-1.5 text-right font-mono tabular-nums ${zColor(row.rawZ)}`}>{row.rawZ !== null ? Math.abs(row.rawZ).toFixed(2) : "—"}</td>
                              <td className={`px-1.5 py-1.5 text-right font-mono tabular-nums ${zColor(row.spreadZ)}`}>{fmt(row.spreadZ)}</td>
                              <td className={`px-1.5 py-1.5 text-right font-mono tabular-nums ${zColor(row.olsResidZ)}`}>{fmt(row.olsResidZ)}</td>
                              <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">{fmt(row.correlation, 3)}</td>
                              <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">{fmt(row.rollingBeta, 3)}</td>
                              <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">{fmt(row.rollingR2, 3)}</td>
                              <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">{fmt(row.betaAdjSpread, 4)}</td>
                              <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">{row.halfLife !== null ? row.halfLife.toFixed(1) : "N/A"}</td>
                              <td className="px-1.5 py-1.5 text-right text-muted-foreground font-mono tabular-nums">{row.dataPoints ?? "—"}</td>
                              {pairsRelShown && (
                                <>
                                  <td
                                    className={`px-1.5 py-1.5 text-right font-mono tabular-nums ${
                                      row.relZ == null ? "text-muted-foreground" : row.relZ <= -2 ? "text-green-400 font-semibold" : row.relZ <= -1 ? "text-green-400" : row.relZ >= 2 ? "text-red-400 font-semibold" : row.relZ >= 1 ? "text-red-400" : "text-foreground"
                                    }`}
                                    title={row.relRatio != null ? `${pairsRunExtras!.relMult!.metric} ratio ${Number(row.relRatio).toFixed(3)} · ${row.relN} obs` : "Relative multiple unavailable (missing or non-positive multiples)"}
                                    data-testid="cell-pairs-relz"
                                  >
                                    {fmt(row.relZ)}
                                  </td>
                                  <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">{row.relPctile != null ? Number(row.relPctile).toFixed(0) : "—"}</td>
                                </>
                              )}
                              {pairsMaShown && (
                                <>
                                  <td className={`px-1.5 py-1.5 text-right font-mono tabular-nums ${row.maSlope == null ? "text-muted-foreground" : row.maSlope > 0 ? "text-green-400" : "text-red-400"}`}>{fmt(row.maSlope, 1)}</td>
                                  <td className={`px-1.5 py-1.5 text-right font-mono tabular-nums ${row.maCurv == null ? "text-muted-foreground" : row.maCurv > 0 ? "text-green-400" : "text-red-400"}`}>{fmt(row.maCurv, 2)}</td>
                                  <td className="px-1.5 py-1.5 text-right font-mono tabular-nums whitespace-nowrap" data-testid="cell-pairs-mastate">
                                    {row.maSlopeDir == null && row.maCurvDir == null ? (
                                      <span className="text-muted-foreground">—</span>
                                    ) : (
                                      <>
                                        <span className={row.maSlopeDir === "up" ? "text-green-400" : "text-red-400"} title="Slope regime · bars since the last slope inflection">
                                          slope {row.maSlopeDir === "up" ? "▲" : "▼"}{row.maSlopeBarsAgo != null ? ` ${row.maSlopeBarsAgo}b` : ""}
                                        </span>
                                        <span className="text-muted-foreground mx-1">·</span>
                                        <span className={row.maCurvDir === "up" ? "text-green-400" : "text-red-400"} title="Curvature regime · bars since the last curvature inflection">
                                          curv {row.maCurvDir === "up" ? "▲" : "▼"}{row.maCurvBarsAgo != null ? ` ${row.maCurvBarsAgo}b` : ""}
                                        </span>
                                      </>
                                    )}
                                  </td>
                                </>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}

      {/* ═══════════════ COINTEGRATION MODE (the former Pair Screener, unchanged) ═══════════════ */}
      {screenMode === "coint" && (
        <div className="flex-1 min-h-0 flex flex-col" data-testid="screener-coint">
          <PairsCointegrationScreener />
        </div>
      )}
    </div>
  );
}
