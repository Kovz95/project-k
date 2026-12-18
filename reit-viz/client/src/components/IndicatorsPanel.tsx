import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { useState, useEffect, useMemo, useRef, type ReactNode } from "react";

import { ResizableSidebar } from "@/components/ResizableSidebar";
import { X, TrendingUp, Copy, ChevronsDownUp, ChevronsUpDown, ChevronDown, Palette, RotateCcw, Plus, Layers, Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import DateInput from "@/components/DateInput";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SelectLabel,
  SelectSeparator,
  SelectGroup,
} from "@/components/ui/select";
import { indicatorPeriods, getMaLines, setMaLines, buildLookbackEntries, setAllLookbackOff, lookbackWindowsForInstance, PANE_OVERLAY_TYPES, overlayPaneLabel } from "./ChartPane";
import type { ActiveIndicators, IndicatorOverlay, MaLine, MaKey } from "./ChartPane";
import { FindBestMAPanel } from "./FindBestMAPanel";
import type { BadgeOpts } from "@/components/IndicatorChips";
import type { HASmoothType, HASmoothConfig } from "@/lib/indicators";
import { computeAcfSweep, type AcfSweepEntry, type OhlcBar } from "@/lib/indicators";
import { loadMaInput, type FindBestMaInput } from "@/lib/findBestMA";
import { getTickers } from "@/lib/dataService";
import MetricPicker from "@/components/MetricPicker";
import {
  ALL_REGISTRY_INDICATORS,
  PANE_INDICATORS,
  getIndicatorDef,
  resolveParams,
  resampleIndicatorBars,
  autocorrSourceFromParam,
  type IndicatorDef,
  type RegistryIndicatorState,
} from "@/lib/indicatorRegistry";
import { chartsName, chartsPickerName, indicatorGroupRank, type PickerName } from "@/lib/indicatorNames";
import { INDICATOR_COLORS, MA_LINE_STYLES, MA_LINE_STYLE_LABELS, MA_OPACITY_STEPS, type MaLineStyle } from "@/lib/chartColors";
import {
  BUILTIN_INSTANCE_DEFS,
  getInstances,
  setInstances,
  paneGroups as instancePaneGroups,
  subChartKeyFor,
  nextIid,
  effGroup,
  instanceLabel,
  chartFreqLabel,
  deleteIndicatorBadge,
  setBadgeChrome,
  type IndicatorInstance,
  type InstanceParamSpec,
  parseSubChartKey,
} from "@/lib/indicatorInstances";
import {
  lineLabel, legacyLineMismatch, primaryLineKey, indicatorOutputs,
  OVERLAY_SOURCE_EVENT, takeOverlaySourceRequest,
  REG_OVERLAY_PREFIX, regOverlayDef, regOverlayTargets, regOverlayTag, regOverlayParams,
  sourceBaseId, overlayDepth, withoutOverlay, MAX_OVERLAY_DEPTH,
} from "@/lib/indicatorLines";
import { IndicatorChipsRow, indicatorBadges } from "@/components/IndicatorChips";
import { useIndicatorColors, type IndicatorColorKey } from "@/lib/indicatorColorsContext";
import { loadServerPref, saveServerPref } from "@/lib/serverPrefs";
import PatternsPanel from "./PatternsPanel";
import { Hinted, HintExplainer } from "@/components/Hinted";
import "@/lib/hints/indicatorsPanel";
import { indHint } from "@/lib/hints/indicatorsPanel";
import { AlertExprField } from "@/stock-alerts/viz/alert-series/AlertExprField";
import { EngineIndicatorNote } from "@/stock-alerts/viz/alert-series/EngineIndicatorNote";
import { engineLinesOf } from "@/lib/engineIndicators";

// ── Indicator sets: named ActiveIndicators snapshots, server-synced ──────
// Saved from whichever pane is selected; applying writes the whole set onto
// the selected pane (or all panes when "Apply to all panes" is on). Stored in
// the server prefs KV so the same sets are available on every computer.
export interface IndicatorSet {
  id: string;
  name: string;
  indicators: ActiveIndicators;
}
export const INDICATOR_SETS_KEY = "reit-viz:indicator-sets";
export function loadIndicatorSets(): IndicatorSet[] {
  try {
    const raw = JSON.parse(localStorage.getItem(INDICATOR_SETS_KEY) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

/**
 * Reusable "Indicator Sets" block — save the active indicators as a named,
 * server-synced set and apply/delete saved sets. Rendered by EVERY indicators
 * panel in the app (the shared IndicatorsPanel used on Charts/Correlation/
 * Macro, and the Pairs page's own panel) so the same sets are available
 * everywhere. The host decides what "apply" targets via onApply.
 */
export function IndicatorSetsSection({
  activeIndicators,
  onApply,
  applyHint = "",
}: {
  activeIndicators: ActiveIndicators;
  onApply: (indicators: ActiveIndicators) => void;
  /** Appended to the apply tooltip, e.g. " to ALL panes". */
  applyHint?: string;
}) {
  const [indicatorSets, setIndicatorSets] = useState<IndicatorSet[]>(() => loadIndicatorSets());
  const [setName, setSetName] = useState("");
  useEffect(() => {
    let cancelled = false;
    void loadServerPref<IndicatorSet[]>(INDICATOR_SETS_KEY).then((srv) => {
      if (!cancelled && Array.isArray(srv)) setIndicatorSets(srv);
    });
    return () => { cancelled = true; };
  }, []);
  const saveIndicatorSet = () => {
    const name = setName.trim() || `Set ${indicatorSets.length + 1}`;
    const s: IndicatorSet = { id: `is-${Date.now()}`, name, indicators: activeIndicators };
    const next = [...indicatorSets.filter((x) => x.name !== name), s];
    setIndicatorSets(next);
    saveServerPref(INDICATOR_SETS_KEY, next);
    setSetName("");
  };
  const deleteIndicatorSet = (id: string) => {
    const next = indicatorSets.filter((x) => x.id !== id);
    setIndicatorSets(next);
    saveServerPref(INDICATOR_SETS_KEY, next);
  };
  /** Human summary of what a set contains, e.g. "SMA, RSI, BOLLINGER +2".
   *  Bookkeeping containers (instances/registry/…) expand to the indicator
   *  names they hold instead of appearing as opaque keys. */
  const summarizeSet = (s: IndicatorSet): string => {
    const ind = (s.indicators || {}) as any;
    const names: string[] = [];
    for (const k of Object.keys(ind)) {
      if (ind[k] === undefined || ind[k] === false) continue;
      if (k === "instances") names.push(...Object.keys(ind.instances ?? {}));
      else if (k === "registry") names.push(...Object.keys(ind.registry ?? {}).filter((id) => ind.registry[id]?.enabled));
      else if (k === "maLines" || k === "maFreq" || k === "hiddenSubCharts" || k === "rsiFreq") continue;
      else names.push(k);
    }
    const keys = [...new Set(names)];
    if (keys.length === 0) return "empty (clears indicators)";
    const shown = keys.slice(0, 3).map((k) => k.toUpperCase());
    return shown.join(", ") + (keys.length > 3 ? ` +${keys.length - 3}` : "");
  };

  return (
    <div className="space-y-2">
      <div className="flex gap-1">
        <Hinted id="shared-ind-set-name"><Input
          placeholder="Save current as…"
          className="h-7 text-[11px] flex-1"
          value={setName}
          onChange={(e) => setSetName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") saveIndicatorSet(); }}
          data-testid="indicator-set-name"
        /></Hinted>
        <Hinted id="shared-ind-set-save"><Button
          variant="outline"
          size="sm"
          className="h-7 px-2 text-[10px] gap-1 flex-shrink-0"
          onClick={saveIndicatorSet}
          data-testid="indicator-set-save"
        >
          <Plus className="w-3 h-3" />
          Save
        </Button></Hinted>
      </div>
      {indicatorSets.length === 0 ? (
        <div className="text-[10px] text-muted-foreground">
          No saved sets yet — configure indicators, then save them as a named set you can apply anywhere in the app, on any computer.
        </div>
      ) : (
        <div className="space-y-1">
          {indicatorSets.map((s) => (
            <div key={s.id} className="flex items-center gap-1 group">
              <Hinted id="shared-ind-set-apply" hint={indHint("shared-ind-set-apply", `"${s.name}" = ${summarizeSet(s)}${applyHint}.`)}><button
                type="button"
                onClick={() => { if (s.indicators && typeof s.indicators === "object") onApply(s.indicators); }}
                className="flex-1 min-w-0 flex items-center gap-1.5 rounded border border-border bg-secondary/40 hover:bg-secondary px-2 py-1 text-left transition-colors"
                data-testid={`indicator-set-apply-${s.name}`}
              >
                <Layers className="w-3 h-3 shrink-0 text-primary" />
                <span className="text-[11px] font-medium truncate">{s.name}</span>
                <span className="text-[9px] text-muted-foreground truncate ml-auto">{summarizeSet(s)}</span>
              </button></Hinted>
              <Hinted id="shared-ind-set-delete" hint={indHint("shared-ind-set-delete", `Set "${s.name}".`)}><Button
                variant="ghost"
                size="sm"
                className="h-6 w-6 p-0 opacity-0 group-hover:opacity-100 transition-opacity"
                onClick={() => deleteIndicatorSet(s.id)}
                data-testid={`indicator-set-delete-${s.name}`}
              >
                <X className="w-3 h-3" />
              </Button></Hinted>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Deep-clone an indicator config so panes never end up sharing nested
 *  sub-objects (maLines / instances / registry). JSON round-trip is fine here:
 *  configs are plain data, and undefined-valued keys dropping out is
 *  equivalent to "off". Hosts must use this per pane inside apply-to-all. */
export function cloneIndicators(ind: ActiveIndicators): ActiveIndicators {
  return JSON.parse(JSON.stringify(ind));
}

/** Minimal pane descriptor the panel needs. Structurally compatible with the
 *  Charts tab's PaneInfo (numeric ids) and with string-keyed hosts (Pairs
 *  chart ids) — the panel is generic over the id type so each host keeps its
 *  own key scheme without a shim. */
export interface PanelPane<Id extends number | string = number | string> {
  id: Id;
  label: string;
  ticker?: string; // primary ticker for this pane (for OHLC-based helpers)
}

interface IndicatorsPanelProps<Id extends number | string> {
  panes: PanelPane<Id>[];
  indicatorsMap: Record<Id, ActiveIndicators>;
  activePaneId: Id | null;
  onSelectPane: (paneId: Id) => void;
  onChangeIndicators: (paneId: Id, indicators: ActiveIndicators) => void;
  /** Write the same indicator config to every pane in ONE atomic update.
   * Must be a single state write — looping onChangeIndicators clobbers, since
   * the host composes each call off the same (stale) map. Assign each pane
   * `cloneIndicators(indicators)`, not a shallow spread, so panes don't alias
   * the same nested maLines/instances/registry objects. */
  onApplyToAllPanes: (indicators: ActiveIndicators) => void;
  /** Copy ONE indicator from a source pane to a target pane (or "all") — a
   *  single atomic merge in the host so it doesn't clobber the other panes. */
  onCopyIndicatorToPane?: (defId: string, srcPaneId: Id, target: Id | "all") => void;
  onClose: () => void;
  /** Chart bar frequency — threaded to registry controls so param inputs show
   *  frequency-specific defaults. */
  frequency?: string;
  /** Badge options for the active-indicator chips row (e.g. the Pairs family
   *  passes { regPrefix: true, haAsOverlay: true } to match its renderer). */
  chipsOpts?: BadgeOpts;
  /** Host-specific extra content rendered after the canonical sections,
   *  before Colors (e.g. the Pairs hidden-sub-panes restore chips). */
  extraSections?: ReactNode;
  /** Pass false when the host's chart renderer cannot draw chart patterns —
   *  hides the Pattern Recognition section instead of showing inert toggles
   *  (e.g. Macro's band renderer has no pattern support). Default true. */
  supportsPatterns?: boolean;
  /** Namespace for pattern-settings keys — must match the ChartPane
   *  patternsScope the host renders with (e.g. Correlation passes "corr" so
   *  its numeric pane ids don't clobber the Charts tab's saved settings). */
  patternsScope?: string;
  /** Host-owned "apply to all" mode (walls bind it to the wall's saved Sync
   *  setting). Absent -> the panel's own unsaved switch. */
  applyAllMode?: { on: boolean; onChange: (on: boolean) => void; label: string; onLabel: string };
}

/** Ordered list of collapsible section titles in the indicators sidebar. */
const INDICATOR_SECTIONS = [
  "Indicator Sets",
  "Moving Averages",
  "Oscillators",
  "Volatility",
  "Overlays",
  "Volume",
  "Trend",
  "More Indicators",
  "Statistical",
  "Indicator Overlays",
] as const;

/** Clickable section header — toggles its section open/closed with a rotating chevron.
 *  Exported for the Pairs (Compare) panel, which mirrors this panel's layout. */
export function SectionHeader({
  title,
  collapsed,
  onToggle,
  className = "",
}: {
  title: string;
  collapsed: boolean;
  onToggle: () => void;
  className?: string;
}) {
  return (
    <Hinted id="shared-ind-section" hint={indHint("shared-ind-section", `${title}: ${collapsed ? "collapsed" : "expanded"} now.`)}><button
      type="button"
      onClick={onToggle}
      aria-expanded={!collapsed}
      className={`flex w-full items-center justify-between gap-2 text-[10px] text-muted-foreground font-semibold uppercase tracking-wider hover:text-foreground transition-colors ${className}`}
    >
      <span>{title}</span>
      <ChevronDown
        className={`w-3 h-3 shrink-0 transition-transform ${collapsed ? "-rotate-90" : ""}`}
      />
    </button></Hinted>
  );
}

/** Compact row for a moving-average indicator with preset buttons + custom input */
/** Multi-select period picker: preset buttons toggle membership (several can
 *  be active at once → one indicator line per period), non-preset periods
 *  show as removable chips, and the number input ADDS a period on Enter.
 *  Clicking a period while the indicator is off turns it on with just that
 *  period. */
export function PeriodMultiSelect({
  presets,
  active,
  onChange,
  testid,
  min = 2,
}: {
  presets: number[];
  active: number | number[] | undefined;
  onChange: (list: number[] | undefined) => void;
  testid: string;
  min?: number;
}) {
  const list = indicatorPeriods(active);
  const [custom, setCustom] = useState("");
  const toggle = (p: number) => {
    const next = list.includes(p)
      ? list.filter((x) => x !== p)
      : [...list, p].sort((a, b) => a - b);
    onChange(next.length ? next : undefined);
  };
  return (
    <>
      {presets.map((p) => (
        <Hinted key={p} id="shared-ind-multi-preset" hint={indHint("shared-ind-multi-preset", `${p}: ${list.includes(p) ? "in the list — click removes it" : "not in the list — click adds it"}.`)}><Button
          variant={list.includes(p) ? "default" : "secondary"}
          size="sm"
          className="h-6 px-2 text-[10px] flex-1"
          onClick={() => toggle(p)}
        >
          {p}
        </Button></Hinted>
      ))}
      {list.filter((p) => !presets.includes(p)).map((p) => (
        <Hinted key={p} id="shared-ind-multi-chip" hint={indHint("shared-ind-multi-chip", `Value ${p}; ${list.length} value(s) in the list now.`)}><Button
          variant="default"
          size="sm"
          className="h-6 px-1.5 text-[10px]"
          onClick={() => toggle(p)}
        >
          {p} ×
        </Button></Hinted>
      ))}
      <Hinted id="shared-ind-multi-input" hint={indHint("shared-ind-multi-input", `Minimum ${min}. ${list.length ? `${list.length} value(s) active: ${list.join(", ")}.` : "No value yet."}`)}><Input
        type="number"
        placeholder="+#"
        className="h-6 w-14 text-[10px] px-1.5"
        value={custom}
        min={min}
        onChange={(e) => setCustom(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            const n = parseInt(custom, 10);
            if (Number.isFinite(n) && n >= min) {
              toggle(n);
              setCustom("");
            }
          }
        }}
        data-testid={testid}
      /></Hinted>
    </>
  );
}

/** One moving-average type row. Renders a LIST of line instances, each with its
 *  own period + compute frequency, so the same period can appear at multiple
 *  frequencies at once (e.g. SMA 200 daily AND SMA 200 weekly). Exported so
 *  every charting surface (Charts, Pairs, …) shows the identical control. */
export function MaRow({
  label,
  presets,
  defaultLen,
  lines,
  onChangeLines,
  frequency,
}: {
  label: string;
  presets: number[];
  defaultLen: number;
  /** Current line instances (period + freq) for this MA type. */
  lines: MaLine[];
  onChangeLines: (lines: MaLine[]) => void;
  /** The chart's own bar frequency — labels the "Chart" option ("Chart (D)"). */
  frequency?: string;
}) {
  const on = lines.length > 0;
  // Remember the last non-empty selection so the on/off switch restores it.
  const lastRef = useRef<MaLine[]>(lines.length ? lines : [{ p: defaultLen, f: "chart" }]);
  if (lines.length) lastRef.current = lines;

  // Each MA's colour key is its lowercased label (sma, ema, dema, …). Show
  // inline colour/width/style controls so the line styling is editable right
  // where it's toggled; it drives the same store as the "Colors" section.
  const colorKey = label.toLowerCase();
  const hasColor = colorKey in INDICATOR_COLORS;

  const setLine = (i: number, patch: Partial<MaLine>) =>
    onChangeLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const removeLine = (i: number) => onChangeLines(lines.filter((_, j) => j !== i));
  const addLine = (p = defaultLen, f: MaLine["f"] = "chart") => onChangeLines([...lines, { p, f }]);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-1">
        <div className="flex flex-wrap items-center gap-1 min-w-0">
          {hasColor && <ColorSwatch colorKey={colorKey as IndicatorColorKey} label={label} compact />}
          {hasColor && <WidthCycle colorKey={colorKey as IndicatorColorKey} label={label} />}
          {hasColor && <StyleCycle colorKey={colorKey as IndicatorColorKey} label={label} />}
          {hasColor && <OpacityCycle colorKey={colorKey as IndicatorColorKey} label={label} />}
          {hasColor && <GradientToggle colorKey={colorKey as IndicatorColorKey} label={label} />}
          <Label className="text-xs font-medium ml-0.5">{label}</Label>
        </div>
        <Hinted id="shared-ind-toggle" hint={indHint("shared-ind-toggle", `${label} moving average: ${on ? `${lines.length} line(s) on` : "off"}.`)}><Switch
          checked={on}
          onCheckedChange={(v) => onChangeLines(v ? lastRef.current : [])}
          data-testid={`toggle-${colorKey}`}
        /></Hinted>
      </div>
      {on && (
        <div className="space-y-1 pl-0.5">
          {lines.map((l, i) => (
            <div key={i} className="flex flex-wrap items-center gap-1" data-testid={`ma-line-${colorKey}-${i}`}>
              <Hinted id="shared-ind-ma-period" hint={indHint("shared-ind-ma-period", `${label} line ${i + 1}: ${l.p} bars.`)}><Input
                type="number"
                className="h-6 w-16 text-[10px] px-1.5"
                value={l.p}
                min={1}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v > 0) setLine(i, { p: v });
                }}
                data-testid={`ma-period-${colorKey}-${i}`}
              /></Hinted>
              <Hinted id="shared-ind-freq"><select
                className="h-6 text-[10px] px-1 rounded-md border border-input bg-background"
                value={l.f ?? "chart"}
                onChange={(e) => setLine(i, { f: e.target.value as MaLine["f"] })}
                data-testid={`ma-freq-${colorKey}-${i}`}
              >
                <option value="chart">{chartFreqLabel(frequency)}</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select></Hinted>
              <Hinted id="shared-ind-labels-off" hint={indHint("shared-ind-labels-off", l.labelsOff ? "Hidden for this line now — click to show it again." : "Shown now (follows the pane's Labels mode) — click to hide it for this line.")}><button
                type="button"
                onClick={() => setLine(i, { labelsOff: l.labelsOff ? undefined : true })}
                className={`h-6 px-1 text-[9px] rounded border border-input ${l.labelsOff ? "opacity-40 line-through" : "text-muted-foreground"}`}
                data-testid={`ma-labels-${colorKey}-${i}`}
              >
                L
              </button></Hinted>
              <Hinted id="shared-ind-pxline-off" hint={indHint("shared-ind-pxline-off", l.priceLineOff ? "Hidden for this line now — click to show it again." : "Shown now (follows the pane's Px line mode) — click to hide it for this line.")}><button
                type="button"
                onClick={() => setLine(i, { priceLineOff: l.priceLineOff ? undefined : true })}
                className={`h-6 px-1 text-[9px] rounded border border-input ${l.priceLineOff ? "opacity-40 line-through" : "text-muted-foreground"}`}
                data-testid={`ma-pxline-${colorKey}-${i}`}
              >
                P
              </button></Hinted>
              <Hinted id="shared-ind-lookback-w" hint={indHint("shared-ind-lookback-w", `${l.lookbackOff ? "Hidden" : "Shown"} now — window ${l.p} bars${l.f === "weekly" ? " (weekly)" : l.f === "monthly" ? " (monthly)" : ""}.`)}><button
                type="button"
                onClick={() => setLine(i, { lookbackOff: l.lookbackOff ? undefined : true })}
                className={`h-6 px-1 text-[9px] rounded border border-input ${l.lookbackOff ? "opacity-40 line-through" : "text-muted-foreground"}`}
                data-testid={`ma-lookback-${colorKey}-${i}`}
              >
                W
              </button></Hinted>
              <Hinted id="shared-ind-row-remove" hint={indHint("shared-ind-row-remove", `${label} ${l.p}.`)}><button
                type="button"
                onClick={() => removeLine(i)}
                className="p-0.5 text-muted-foreground dark:text-muted-foreground/85 hover:text-foreground"
                data-testid={`ma-remove-${colorKey}-${i}`}
              >
                <X className="w-3 h-3" />
              </button></Hinted>
            </div>
          ))}
          <div className="flex items-center gap-1 flex-wrap">
            <Hinted id="shared-ind-row-add" hint={indHint("shared-ind-row-add", `${label}: new line copies the last row (${lines[lines.length - 1]?.p ?? defaultLen} bars).`)}><button
              type="button"
              onClick={() => addLine()}
              className="h-6 px-1.5 text-[10px] rounded border border-input flex items-center gap-1 hover:bg-accent"
              data-testid={`ma-add-${colorKey}`}
            >
              <Plus className="w-3 h-3" /> Add line
            </button></Hinted>
            {presets.map((pv) => (
              <Hinted key={pv} id="shared-ind-row-preset" hint={indHint("shared-ind-row-preset", `${label} ${pv} on the chart's bars.`)}><button
                type="button"
                onClick={() => addLine(pv)}
                className="h-6 px-1.5 text-[10px] rounded border border-input hover:bg-accent"
                data-testid={`ma-preset-${colorKey}-${pv}`}
              >
                +{pv}
              </button></Hinted>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Instance rows for one indicator (built-in or registry): one row per
 *  INSTANCE, each with its own params + compute frequency + pane placement.
 *  Generalizes MaRow to every indicator — this is what lets RSI 14 daily and
 *  RSI 14 weekly run at once, or ROC 14 and ROC 20 sit in separate panes.
 *  New instances default to their OWN pane; the pane dropdown merges an
 *  instance into another instance's pane (same indicator only). Exported so
 *  every charting surface (Charts, Pairs, Macro, …) shows the identical
 *  control. The enclosing on/off Switch stays with the caller. */
/** Runtime `read` for a generated parameter input: indicator · param, range, default. */
function paramHintRead(label: string, pr: InstanceParamSpec | IndicatorDef["params"][number]): string {
  const spec = pr as IndicatorDef["params"][number];
  const rng = [
    spec.min !== undefined ? `min ${spec.min}` : null,
    spec.max !== undefined ? `max ${spec.max}` : null,
    spec.step !== undefined && spec.step !== 1 ? `step ${spec.step}` : null,
  ].filter(Boolean).join(", ");
  return `${label} · ${pr.label}${rng ? ` (${rng})` : ""}; default ${pr.default}.`;
}

export function InstanceRows({
  indKey,
  label,
  params,
  instances,
  onChange,
  showPane = true,
  presets = [],
  multiParamKey,
  components,
  textParams,
  frequency,
}: {
  indKey: string;
  label: string;
  /** Param schema: BUILTIN_INSTANCE_DEFS[key].params or an IndicatorDef's. */
  params: InstanceParamSpec[] | IndicatorDef["params"];
  instances: IndicatorInstance[];
  onChange: (list: IndicatorInstance[]) => void;
  /** False for overlay indicators — they draw on the price chart. */
  showPane?: boolean;
  /** Quick-add buttons seeding the FIRST param with the preset value. */
  presets?: number[];
  /** Registry multiInstanceParam key — that param edits as a value list. */
  multiParamKey?: string;
  /** Per-instance show/hide-able sub-parts (Ichimoku lines/cloud …). */
  components?: IndicatorDef["components"];
  /** Text settings (the Alert indicator's expression), edited per instance under its row. */
  textParams?: IndicatorDef["textParams"];
  /** The chart's own bar frequency — labels the "Chart" option ("Chart (D)"). */
  frequency?: string;
}) {
  const { colors } = useIndicatorColors();
  const defaultsFor = (): Record<string, number> =>
    Object.fromEntries(params.map((p) => [p.key, p.default]));
  const setInst = (i: number, patch: Partial<IndicatorInstance>) =>
    onChange(instances.map((inst, j) => (j === i ? { ...inst, ...patch } : inst)));
  const setParam = (i: number, key: string, v: number | number[] | undefined) => {
    const inst = instances[i];
    const nextParams = { ...inst.params };
    if (v === undefined) delete nextParams[key];
    else nextParams[key] = v;
    setInst(i, { params: nextParams });
  };
  const addInstance = (firstParamValue?: number) => {
    const last = instances[instances.length - 1];
    const p = last ? { ...last.params } : defaultsFor();
    if (firstParamValue !== undefined && params.length > 0) p[params[0].key] = firstParamValue;
    const text = textParams?.length
      ? { ...Object.fromEntries(textParams.map((t) => [t.key, t.default])), ...(last?.text ?? {}) }
      : undefined;
    // Own pane by default: no `pane` field ⇒ group = its own iid.
    onChange([...instances, { iid: nextIid(instances), params: p, ...(text ? { text } : {}) }]);
  };
  const removeInstance = (i: number) => onChange(instances.filter((_, j) => j !== i));

  // Pane groups in first-appearance order — the dropdown labels them Pane 1…N.
  const groups: string[] = [];
  for (const inst of instances) {
    const g = effGroup(inst);
    if (!groups.includes(g)) groups.push(g);
  }

  const paramValue = (inst: IndicatorInstance, key: string, dflt: number): number => {
    const v = inst.params[key];
    const n = Array.isArray(v) ? v[0] : v;
    return typeof n === "number" && Number.isFinite(n) ? n : dflt;
  };

  return (
    <div className="space-y-1 pl-0.5">
      {instances.map((inst, i) => {
        const own = effGroup(inst);
        return (
          <div key={inst.iid} className="space-y-1" data-testid={`inst-row-${indKey}-${i}`}>
            <div className="flex items-center gap-1 flex-wrap">
              {params.map((pr) =>
                multiParamKey && pr.key === multiParamKey ? (
                  <PeriodMultiSelect
                    key={pr.key}
                    presets={[]}
                    active={(inst.params[pr.key] as number | number[] | undefined) ?? pr.default}
                    onChange={(list) =>
                      setParam(i, pr.key, list?.length ? (list.length === 1 ? list[0] : list) : undefined)
                    }
                    testid={`inst-param-${indKey}-${i}-${pr.key}`}
                    min={(pr as IndicatorDef["params"][number]).min}
                  />
                ) : (pr as IndicatorDef["params"][number]).options ? (
                  <Hinted key={pr.key} id="shared-ind-param" hint={indHint("shared-ind-param", `${label} · ${pr.label}: ${(pr as IndicatorDef["params"][number]).options!.map((o) => o.label).join(" / ")}.`)}><select
                    className="h-6 text-[10px] px-1 rounded-md border border-input bg-background"
                    value={paramValue(inst, pr.key, pr.default)}
                    onChange={(e) => setParam(i, pr.key, Number(e.target.value))}
                    data-testid={`inst-param-${indKey}-${i}-${pr.key}`}
                  >
                    {(pr as IndicatorDef["params"][number]).options!.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select></Hinted>
                ) : (
                  <Hinted key={pr.key} id="shared-ind-param" hint={indHint("shared-ind-param", paramHintRead(label, pr))}><Input
                    type="number"
                    className="h-6 w-14 text-[10px] px-1.5"
                    value={paramValue(inst, pr.key, pr.default)}
                    min={pr.min}
                    step={pr.step ?? 1}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) setParam(i, pr.key, v);
                    }}
                    data-testid={`inst-param-${indKey}-${i}-${pr.key}`}
                  /></Hinted>
                ),
              )}
              <Hinted id="shared-ind-freq"><select
                className="h-6 text-[10px] px-1 rounded-md border border-input bg-background"
                value={inst.freq ?? "chart"}
                onChange={(e) => {
                  const f = e.target.value;
                  setInst(i, { freq: f === "weekly" || f === "monthly" ? f : undefined });
                }}
                data-testid={`inst-freq-${indKey}-${i}`}
              >
                <option value="chart">{chartFreqLabel(frequency)}</option>
                <option value="weekly">W</option>
                <option value="monthly">M</option>
              </select></Hinted>
              {showPane && (
                <Hinted id="shared-ind-pane" hint={indHint("shared-ind-pane", `${instanceLabel(indKey, inst)}: ${inst.pane ? `merged into Pane ${groups.indexOf(effGroup(inst)) + 1}` : "own pane"} now.`)}><select
                  className="h-6 text-[10px] px-1 rounded-md border border-input bg-background"
                  value={inst.pane ?? "__own"}
                  onChange={(e) => {
                    const v = e.target.value;
                    setInst(i, { pane: v === "__own" ? undefined : v });
                  }}
                  data-testid={`inst-pane-${indKey}-${i}`}
                >
                  <option value="__own">Own pane</option>
                  {groups
                    .filter((g) => g !== (inst.pane ?? "") && g !== inst.iid)
                    .map((g) => (
                      <option key={g} value={g}>
                        Pane {groups.indexOf(g) + 1}
                      </option>
                    ))}
                  {inst.pane && <option value={inst.pane}>Pane {groups.indexOf(effGroup(inst)) + 1}</option>}
                </select></Hinted>
              )}
              {/* Per-instance chrome: hide just this instance's axis labels /
                  current-value line (pane-wide toolbar toggles stay master) */}
              <Hinted id="shared-ind-labels-off" hint={indHint("shared-ind-labels-off", inst.labelsOff ? "Hidden for this instance now — click to show again." : "Shown now (follows the pane's Labels mode) — click to hide for this instance.")}><button
                type="button"
                onClick={() => setInst(i, { labelsOff: inst.labelsOff ? undefined : true })}
                className={`h-6 px-1 text-[9px] rounded border border-input ${inst.labelsOff ? "opacity-40 line-through" : "text-muted-foreground"}`}
                data-testid={`inst-labels-${indKey}-${i}`}
              >
                L
              </button></Hinted>
              <Hinted id="shared-ind-pxline-off" hint={indHint("shared-ind-pxline-off", inst.priceLineOff ? "Hidden for this instance now — click to show again." : "Shown now (follows the pane's Px line mode) — click to hide for this instance.")}><button
                type="button"
                onClick={() => setInst(i, { priceLineOff: inst.priceLineOff ? undefined : true })}
                className={`h-6 px-1 text-[9px] rounded border border-input ${inst.priceLineOff ? "opacity-40 line-through" : "text-muted-foreground"}`}
                data-testid={`inst-pxline-${indKey}-${i}`}
              >
                P
              </button></Hinted>
              {(() => {
                // Hover lookback-window line(s) — disabled when this indicator
                // has no window (OBV, PSAR, TD …). Pane-wide switch stays master.
                const wins = lookbackWindowsForInstance(indKey, inst, frequency);
                const spans = wins.map((w) => `${w.label} ${w.bars}`).join(", ");
                return (
                  <Hinted id="shared-ind-lookback-w" hint={indHint("shared-ind-lookback-w", wins.length === 0 ? `${label} has no lookback window — nothing to draw.` : `${inst.lookbackOff ? "Hidden" : "Shown"} now — ${spans} bars.`)}><button
                    type="button"
                    disabled={wins.length === 0}
                    onClick={() => setInst(i, { lookbackOff: inst.lookbackOff ? undefined : true })}
                    className={`h-6 px-1 text-[9px] rounded border border-input ${wins.length === 0 ? "opacity-25 cursor-not-allowed" : inst.lookbackOff ? "opacity-40 line-through" : "text-muted-foreground"}`}
                    data-testid={`inst-lookback-${indKey}-${i}`}
                    data-lookback-bars={wins.map((w) => w.bars).join(",")}
                  >
                    W
                  </button></Hinted>
                );
              })()}
              <Hinted id="shared-ind-row-duplicate" hint={indHint("shared-ind-row-duplicate", `${instanceLabel(indKey, inst)}.`)}><button
                type="button"
                onClick={() => onChange([...instances, { ...inst, iid: nextIid(instances), pane: undefined }])}
                className="p-0.5 text-muted-foreground dark:text-muted-foreground/85 hover:text-foreground"
                data-testid={`inst-dup-${indKey}-${i}`}
              >
                <Copy className="w-3 h-3" />
              </button></Hinted>
              <Hinted id="shared-ind-row-remove" hint={indHint("shared-ind-row-remove", `${instanceLabel(indKey, inst)}.`)}><button
                type="button"
                onClick={() => removeInstance(i)}
                className="p-0.5 text-muted-foreground dark:text-muted-foreground/85 hover:text-foreground"
                data-testid={`inst-remove-${indKey}-${i}`}
              >
                <X className="w-3 h-3" />
              </button></Hinted>
              <span className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 truncate max-w-[70px]" title={instanceLabel(indKey, inst)}>
                {instanceLabel(indKey, inst)}
              </span>
            </div>
            {(() => {
              // The engine's own indicators: why a line isn't drawn, in the engine's words.
              const lines = engineLinesOf(indKey);
              if (!lines) return null;
              const p = Object.fromEntries(params.map((x) => [x.key, paramValue(inst, x.key, x.default)]));
              return <EngineIndicatorNote lines={lines} params={p} testid={`inst-engine-note-${indKey}-${i}`} />;
            })()}
            {textParams?.map((tp) => (
              <AlertExprField
                key={tp.key}
                value={inst.text?.[tp.key] ?? tp.default}
                placeholder={tp.placeholder}
                onPrice={!showPane}
                onCommit={(v) => setInst(i, { text: { ...(inst.text ?? {}), [tp.key]: v } })}
                testid={`inst-text-${indKey}-${i}-${tp.key}`}
              />
            ))}
            {components && components.length > 0 && (
              <div className="flex flex-wrap gap-1 items-center" data-testid={`inst-components-${indKey}-${i}`}>
                {components.map((c) => {
                  const hidden = (inst.hiddenParts ?? []).includes(c.key);
                  const tint = c.colorKey ? colors[c.colorKey as IndicatorColorKey] : undefined;
                  return (
                    <Hinted key={c.key} id="shared-ind-component" hint={indHint("shared-ind-component", `${c.label}: ${hidden ? "hidden — click to show" : "shown — click to hide"}.`)}><button
                      type="button"
                      onClick={() => {
                        const cur = new Set(inst.hiddenParts ?? []);
                        if (cur.has(c.key)) cur.delete(c.key);
                        else cur.add(c.key);
                        setInst(i, { hiddenParts: [...cur] });
                      }}
                      className={`flex items-center gap-1 h-5 px-1 rounded border border-input text-[9px] transition-opacity ${hidden ? "opacity-40" : ""}`}
                      data-testid={`inst-component-${indKey}-${i}-${c.key}`}
                    >
                      {tint && <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: tint }} />}
                      {hidden ? <EyeOff className="w-2.5 h-2.5" /> : <Eye className="w-2.5 h-2.5" />}
                      {c.label}
                    </button></Hinted>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
      <div className="flex items-center gap-1 flex-wrap">
        <Hinted id="shared-ind-row-add" hint={indHint("shared-ind-row-add", `${label}: ${instances.length} instance(s) now; the new one copies the last row's params.`)}><button
          type="button"
          onClick={() => addInstance()}
          className="h-6 px-1.5 text-[10px] rounded border border-input flex items-center gap-1 hover:bg-accent"
          data-testid={`inst-add-${indKey}`}
        >
          <Plus className="w-3 h-3" /> Add
        </button></Hinted>
        {presets.map((pv) => (
          <Hinted key={pv} id="shared-ind-row-preset" hint={indHint("shared-ind-row-preset", `${label} ${pv} on the chart's bars, own pane.`)}><button
            type="button"
            onClick={() => addInstance(pv)}
            className="h-6 px-1.5 text-[10px] rounded border border-input hover:bg-accent"
            data-testid={`inst-preset-${indKey}-${pv}`}
          >
            +{pv}
          </button></Hinted>
        ))}
      </div>
    </div>
  );
}

/** Built-in indicator section: label + on/off Switch + InstanceRows, with the
 *  MaRow-style "remember last selection" restore on re-toggle. */
export function BuiltinInstanceSection({
  indKey,
  title,
  activeIndicators,
  onChange,
  presets,
  className,
  frequency,
}: {
  indKey: keyof typeof BUILTIN_INSTANCE_DEFS;
  title: string;
  activeIndicators: ActiveIndicators;
  onChange: (i: ActiveIndicators) => void;
  presets?: number[];
  className?: string;
  /** The chart's own bar frequency — labels the "Chart" freq option. */
  frequency?: string;
}) {
  const def = BUILTIN_INSTANCE_DEFS[indKey];
  const instances = getInstances(activeIndicators, indKey);
  const on = instances.length > 0;
  const lastRef = useRef<IndicatorInstance[]>(
    on ? instances : [{ iid: "i1", params: Object.fromEntries(def.params.map((p) => [p.key, p.default])) }],
  );
  if (on) lastRef.current = instances;
  const write = (list: IndicatorInstance[]) => onChange(setInstances(activeIndicators, indKey, list));
  return (
    <div className={`space-y-2 ${className ?? ""}`}>
      <div className="flex items-center justify-between gap-2">
        <Label className="text-xs font-medium">{title}</Label>
        <Hinted id="shared-ind-toggle" hint={indHint("shared-ind-toggle", `${title} (${def.target === "pane" ? "sub-pane" : "overlay"}): ${on ? `${instances.length} instance(s) on` : "off"}.`)}><Switch
          checked={on}
          onCheckedChange={(v) => write(v ? lastRef.current : [])}
          data-testid={`toggle-${indKey}`}
        /></Hinted>
      </div>
      {on && (
        <InstanceRows
          indKey={indKey}
          label={title}
          params={def.params}
          instances={instances}
          onChange={write}
          showPane={def.target === "pane"}
          presets={presets}
          frequency={frequency}
        />
      )}
    </div>
  );
}

/** Heikin-Ashi with smoothing parameter controls (like TradingView) */
function HeikinAshiControls({
  activeIndicators,
  onChangeIndicators,
}: {
  activeIndicators: ActiveIndicators;
  onChangeIndicators: (i: ActiveIndicators) => void;
}) {
  const haVal = activeIndicators.heikinAshi;
  const isOn = !!haVal;
  const smoothCfg: HASmoothConfig =
    typeof haVal === "object" ? haVal : { type: "none", period: 10 };

  const [smoothType, setSmoothType] = useState<HASmoothType>(smoothCfg.type);
  const [smoothPeriod, setSmoothPeriod] = useState(smoothCfg.period);

  const update = (type: HASmoothType, period: number) => {
    setSmoothType(type);
    setSmoothPeriod(period);
    if (isOn) {
      const val: boolean | HASmoothConfig =
        type === "none" ? true : { type, period };
      onChangeIndicators({ ...activeIndicators, heikinAshi: val });
    }
  };

  const toggle = (on: boolean) => {
    if (!on) {
      onChangeIndicators({ ...activeIndicators, heikinAshi: undefined });
    } else {
      const val: boolean | HASmoothConfig =
        smoothType === "none" ? true : { type: smoothType, period: smoothPeriod };
      onChangeIndicators({ ...activeIndicators, heikinAshi: val });
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div>
          <Label className="text-xs font-medium">{chartsName("builtin:heikinAshi", "Heikin-Ashi")}</Label>
          <p className="text-[10px] text-muted-foreground mt-0.5">Candle overlay in sub-pane</p>
        </div>
        <Hinted id="shared-ind-toggle" hint={indHint("shared-ind-toggle", `Heikin-Ashi candles in a sub-pane below the price chart: ${isOn ? `on${smoothType !== "none" ? `, ${smoothType} ${smoothPeriod} smoothing` : ""}` : "off"}.`)}><Switch
          checked={isOn}
          onCheckedChange={toggle}
          data-testid="toggle-heikin-ashi"
        /></Hinted>
      </div>
      {/* Smoothing MA type */}
      <div className="flex flex-wrap gap-1 items-center">
        <span className="text-[10px] text-muted-foreground w-12">Smooth:</span>
        {(["none", "SMA", "EMA", "WMA"] as HASmoothType[]).map((t) => (
          <Hinted key={t} id="shared-ind-ha-smooth" hint={indHint("shared-ind-ha-smooth", `${t === "none" ? "Off" : t}${smoothType === t ? " (current)" : ""}.`)}><Button
            variant={smoothType === t ? "default" : "secondary"}
            size="sm"
            className="h-5 px-1.5 text-[9px] flex-1"
            onClick={() => update(t, smoothPeriod)}
          >
            {t === "none" ? "Off" : t}
          </Button></Hinted>
        ))}
      </div>
      {/* Smoothing period */}
      {smoothType !== "none" && (
        <div className="flex gap-1 items-center">
          <span className="text-[10px] text-muted-foreground w-12">Period:</span>
          {[5, 10, 14, 20].map((p) => (
            <Hinted key={p} id="shared-ind-ha-period" hint={indHint("shared-ind-ha-period", `${p} bars${smoothPeriod === p ? " (current)" : ""}.`)}><Button
              variant={smoothPeriod === p ? "default" : "secondary"}
              size="sm"
              className="h-5 px-1.5 text-[9px] flex-1"
              onClick={() => update(smoothType, p)}
            >
              {p}
            </Button></Hinted>
          ))}
          <Hinted id="shared-ind-ha-period-input" hint={indHint("shared-ind-ha-period-input", `Current: ${smoothPeriod} bars.`)}><Input
            type="number"
            placeholder="#"
            className="h-5 w-12 text-[9px] px-1"
            min={2}
            onChange={(e) => {
              const n = parseInt(e.target.value);
              if (n > 1) update(smoothType, n);
            }}
            data-testid="custom-ha-smooth-period"
          /></Hinted>
        </div>
      )}
    </div>
  );
}

/** "Best lag" helper under the Autocorrelation controls (Charts panel only):
 *  full-sample ACF sweep over lags 1..30 of the chosen source series
 *  (Returns / RSI level / RSI change, honoring rsiPeriod and the effective
 *  weekly/monthly frequency), ranked by |AC| with significance marked.
 *  Clicking a row applies that lag to the indicator. */
export function AutocorrBestLagPanel({
  ticker,
  frequency,
  params,
  indicatorFreq,
  onApplyLag,
}: {
  ticker: string | null;
  frequency?: string;
  /** Resolved autocorr params (source / rsiPeriod / lag) from the registry row. */
  params: Record<string, number>;
  /** Per-indicator compute frequency override ("chart" | "weekly" | "monthly"). */
  indicatorFreq?: string;
  onApplyLag: (lag: number) => void;
}) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ entries: AcfSweepEntry[]; label: string; nBars: number; freq: string } | null>(null);
  const [metric, setMetric] = useState<string>("close");
  const [metrics, setMetrics] = useState<string[]>([]);

  // Metric choices = Price plus the ticker's workbook metrics (so the sweep
  // can run on e.g. "P/FFO (FY2)" to match a valuation-ratio pane).
  useEffect(() => {
    let alive = true;
    setMetric("close");
    if (!ticker) { setMetrics([]); return; }
    getTickers()
      .then((list) => {
        if (!alive) return;
        const m = (list.find((t) => t.ticker === ticker)?.metrics ?? []) as string[];
        setMetrics(m.filter((x) => !["close", "open", "high", "low"].includes(x)));
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [ticker]);
  // Shared picker list: price first, then this ticker's own metrics.
  const autocorrMetricList = useMemo(() => ["close", ...metrics], [metrics]);

  // Effective compute frequency: the per-indicator override wins; otherwise
  // follow the chart (hourly charts sweep on daily bars — no intraday here).
  const effFreq =
    indicatorFreq === "weekly" || indicatorFreq === "monthly"
      ? indicatorFreq
      : frequency === "weekly" || frequency === "monthly"
        ? frequency
        : "daily";

  const run = async () => {
    if (!ticker) { setError("No ticker on this pane."); return; }
    setRunning(true);
    setError(null);
    try {
      const input: FindBestMaInput = metric === "close" ? { kind: "close" } : { kind: "workbook", metric };
      const data = await loadMaInput(ticker, input);
      if (!data || data.closes.length < 60) {
        setError(`Not enough data (${data?.closes.length ?? 0} bars; need ≥ 60).`);
        setResult(null);
        return;
      }
      let bars: OhlcBar[] = data.closes.map((c, i) => ({
        time: data.priceDates[i] ?? String(i),
        open: c, high: c, low: c, close: c,
      }));
      if (effFreq === "weekly" || effFreq === "monthly") {
        bars = resampleIndicatorBars(bars, effFreq);
      }
      const src = autocorrSourceFromParam(params.source);
      const entries = computeAcfSweep(bars, src, 30, params.rsiPeriod ?? 14);
      if (!entries.length) {
        setError("Not enough bars after resampling for an ACF sweep.");
        setResult(null);
        return;
      }
      setResult({ entries, label: data.label, nBars: bars.length, freq: effFreq });
    } catch (e: any) {
      setError(`Sweep failed: ${e?.message ?? e}`);
      setResult(null);
    } finally {
      setRunning(false);
    }
  };

  const srcLabel = params.source === 1 ? `RSI${params.rsiPeriod ?? 14} level` : params.source === 2 ? `RSI${params.rsiPeriod ?? 14} change` : "returns";
  const ranked = result ? [...result.entries].sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, 8) : [];

  return (
    <div className="ml-0.5 mt-1 rounded border border-border/60 bg-card/40 p-1.5 space-y-1.5" data-testid="autocorr-best-lag">
      <div className="flex items-center gap-1.5 flex-wrap">
        <Hinted id="shared-ind-acf-run" hint={indHint("shared-ind-acf-run", `Source: ${srcLabel} on ${effFreq} bars${ticker ? ` of ${ticker}` : " (no ticker on this pane)"}.`)}><Button
          variant="outline"
          size="sm"
          className="h-6 px-2 text-[10px]"
          disabled={running}
          onClick={run}
          data-testid="autocorr-best-lag-run"
        >
          {running ? "Scanning…" : "Find best lag"}
        </Button></Hinted>
        {metrics.length > 0 && (
          <MetricPicker
            value={metric}
            onChange={setMetric}
            metrics={autocorrMetricList}
            labelOf={(m) => (m === "close" ? "Price (close)" : m)}
            title="Series to sweep — match it to what this pane plots"
            testId="autocorr-best-lag-metric"
            triggerClassName="h-6 text-[10px] max-w-[9rem]"
          />
        )}
        <span className="text-[9px] text-muted-foreground">
          {srcLabel} · {effFreq}
        </span>
      </div>
      {error && <div className="text-[10px] text-destructive">{error}</div>}
      {result && !error && (
        <div className="space-y-0.5">
          <div className="text-[9px] text-muted-foreground">
            {result.label} · {result.nBars} {result.freq} bars · lags 1–30 by |AC|, ● = significant (95%) · click to apply
          </div>
          {ranked.map((e) => (
            <Hinted key={e.lag} id="shared-ind-acf-row" hint={indHint("shared-ind-acf-row", `Lag ${e.lag}: AC ${e.value >= 0 ? "+" : ""}${e.value.toFixed(3)}, 95 % band ±${e.threshold.toFixed(3)}${e.significant ? " — significant" : ""}${e.lag === params.lag ? " (current lag)" : ""}.`)}><button
              type="button"
              className={`w-full flex items-center justify-between px-1.5 py-0.5 rounded text-[10px] font-mono hover:bg-accent ${
                e.lag === params.lag ? "bg-primary/15" : ""
              }`}
              onClick={() => onApplyLag(e.lag)}
              data-testid={`autocorr-best-lag-row-${e.lag}`}
            >
              <span>lag {e.lag}{e.lag === params.lag ? " ✓" : ""}</span>
              <span className={e.significant ? (e.value >= 0 ? "text-emerald-400" : "text-rose-400") : "text-muted-foreground"}>
                {e.value >= 0 ? "+" : ""}{e.value.toFixed(3)}{e.significant ? " ●" : ""}
              </span>
            </button></Hinted>
          ))}
        </div>
      )}
    </div>
  );
}

/** Auto-generated controls for registry-driven indicators (see
 *  indicatorRegistry.ts). One row per indicator with a toggle + numeric param
 *  inputs, grouped by category. Adding an indicator to the registry makes it
 *  appear here with no edits to this file. */
export function RegistryIndicatorControls({
  activeIndicators,
  onChange,
  frequency,
  renderExtra,
  copyTargets,
  onCopyIndicator,
}: {
  activeIndicators: ActiveIndicators;
  onChange: (i: ActiveIndicators) => void;
  /** Pane bar frequency — shows frequency-specific param defaults so the
   *  inputs match what the pane actually renders. */
  frequency?: string;
  /** Optional bespoke UI injected under an indicator's controls while it is
   *  enabled (e.g. the Charts panel's Best-Lag helper under Autocorrelation).
   *  Callers without extra context (Pairs/Macro) simply omit it. */
  renderExtra?: (def: IndicatorDef, params: Record<string, number>) => ReactNode;
  /** Other panes/charts this indicator can be copied to (id + label). */
  copyTargets?: { id: number | string; label: string }[];
  /** Copy ONE enabled indicator's state to a target pane/chart (or "all"). */
  onCopyIndicator?: (defId: string, target: number | string | "all") => void;
}) {
  const reg = activeIndicators.registry ?? {};
  // Remember each indicator's last instance list so the on/off switch restores
  // it (params, frequencies AND pane layout) instead of resetting to defaults.
  const lastInstRef = useRef<Record<string, IndicatorInstance[]>>({});
  const writeInstances = (id: string, list: IndicatorInstance[]) =>
    onChange(setInstances(activeIndicators, id, list));

  // Each indicator's name and group come from the one indicator list (shared/indicatorCatalog.json, via
  // lib/indicatorNames.ts), so Add Alert and the Scanner show it the same way (indicator-set-parity-plan.md step 9).
  const nameOf = (d: IndicatorDef): PickerName => chartsPickerName(`registry:${d.id}`) ?? { name: d.label, group: d.category };

  // Free-text filter across the (now large) registry — matches the name, the
  // registry's own label, id and group, so the user can jump straight to
  // "kurtosis", "vortex", "winsor", …
  const [indSearch, setIndSearch] = useState("");
  const q = indSearch.trim().toLowerCase();
  const matchDef = (d: IndicatorDef) => {
    if (!q) return true;
    const { name, group } = nameOf(d);
    return [name, d.label, d.id, group].some((t) => t.toLowerCase().includes(q));
  };

  // Groups in the list's order; within one, the registry's order.
  const categories: string[] = [];
  for (const d of ALL_REGISTRY_INDICATORS) if (matchDef(d) && !categories.includes(nameOf(d).group)) categories.push(nameOf(d).group);
  categories.sort((a, b) => indicatorGroupRank(a) - indicatorGroupRank(b));

  return (
    <div className="space-y-4">
      <Hinted id="shared-ind-search" hint={indHint("shared-ind-search", `${ALL_REGISTRY_INDICATORS.length} indicators in the registry${q ? `; ${ALL_REGISTRY_INDICATORS.filter(matchDef).length} match "${indSearch.trim()}"` : ""}.`)}><Input
        type="text"
        placeholder="Search indicators…"
        value={indSearch}
        onChange={(e) => setIndSearch(e.target.value)}
        className="h-7 text-xs"
        data-testid="indicator-search"
      /></Hinted>
      {categories.length === 0 && (
        <div className="text-[10px] text-muted-foreground dark:text-muted-foreground/85 px-0.5">No indicators match “{indSearch}”.</div>
      )}
      {categories.map((cat) => (
        <div key={cat} className="space-y-3">
          <div className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 font-semibold uppercase tracking-wider">{cat}</div>
          {ALL_REGISTRY_INDICATORS.filter((d) => nameOf(d).group === cat && matchDef(d)).map((def) => {
            const { name, group, differs } = nameOf(def);
            const st = reg[def.id];
            const instances = getInstances(activeIndicators, def.id);
            const enabled = instances.length > 0;
            if (enabled) lastInstRef.current[def.id] = instances;
            const p = resolveParams(def, enabled ? { params: instances[0].params } : st, frequency);
            return (
              <div key={def.id} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                    <Label className="text-xs font-medium">{name}</Label>
                    <span className="text-[9px] text-muted-foreground dark:text-muted-foreground/85">
                      {def.renderTarget === "pane" ? "sub-pane" : "overlay"}
                    </span>
                    {differs !== undefined && (
                      // Same name as Add Alert's, other maths (the list's `differs`): say so, and how on hover.
                      <span className="text-[9px] text-amber-800 dark:text-amber-300" title={differs} data-testid={`differs-${def.id}`}>
                        differs from alerts
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    {enabled && onCopyIndicator && copyTargets && copyTargets.length > 0 && (
                      <Popover>
                        <Hinted id="shared-ind-copy-indicator" hint={indHint("shared-ind-copy-indicator", `${name}: ${instances.length} instance(s) → pick a target pane.`)}><PopoverTrigger asChild>
                          <button
                            type="button"
                            className="p-0.5 text-muted-foreground dark:text-muted-foreground/85 hover:text-foreground"
                            data-testid={`copy-indicator-${def.id}`}
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                        </PopoverTrigger></Hinted>
                        <PopoverContent className="w-auto min-w-[9rem] p-1" align="end">
                          <div className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 px-1.5 py-0.5 uppercase tracking-wider truncate">Copy “{name}” to</div>
                          {copyTargets.map((t) => (
                            <Hinted key={String(t.id)} id="shared-ind-copy-indicator-target" hint={indHint("shared-ind-copy-indicator-target", `${name} → ${t.label}.`)}><button
                              type="button"
                              className="block w-full text-left text-[11px] px-1.5 py-1 rounded hover:bg-accent truncate"
                              onClick={() => onCopyIndicator(def.id, t.id)}
                              data-testid={`copy-indicator-${def.id}-to-${t.id}`}
                            >
                              {t.label}
                            </button></Hinted>
                          ))}
                          {copyTargets.length > 1 && (
                            <Hinted id="shared-ind-copy-indicator-target" hint={indHint("shared-ind-copy-indicator-target", `${name} → all ${copyTargets.length} other panes.`)}><button
                              type="button"
                              className="block w-full text-left text-[11px] px-1.5 py-1 mt-0.5 pt-1 rounded hover:bg-accent border-t border-border/50"
                              onClick={() => onCopyIndicator(def.id, "all")}
                              data-testid={`copy-indicator-${def.id}-to-all`}
                            >
                              All others
                            </button></Hinted>
                          )}
                        </PopoverContent>
                      </Popover>
                    )}
                    <Hinted id="shared-ind-toggle" hint={indHint("shared-ind-toggle", `${name} (${group}, ${def.renderTarget === "pane" ? "sub-pane" : "overlay"}): ${enabled ? `${instances.length} instance(s) on` : "off"}.`)}><Switch
                      checked={enabled}
                      onCheckedChange={(on) =>
                        writeInstances(
                          def.id,
                          on
                            ? lastInstRef.current[def.id] ??
                              [{
                                iid: "i1",
                                params: { ...resolveParams(def, st, frequency) },
                                ...(def.textParams?.length
                                  ? { text: { ...Object.fromEntries(def.textParams.map((t) => [t.key, t.default])), ...(st?.text ?? {}) } }
                                  : {}),
                              }]
                            : [],
                        )
                      }
                      data-testid={`toggle-${def.id}`}
                    /></Hinted>
                  </div>
                </div>
                {enabled && (
                  // One row per instance: params + freq + pane placement (see
                  // InstanceRows). Multiple instances = same indicator at
                  // several frequencies/params at once.
                  <InstanceRows
                    indKey={def.id}
                    label={name}
                    params={def.params}
                    instances={instances}
                    onChange={(list) => writeInstances(def.id, list)}
                    showPane={def.renderTarget === "pane"}
                    multiParamKey={def.multiInstanceParam}
                    components={def.components}
                    textParams={def.textParams}
                    frequency={frequency}
                  />
                )}
                {enabled && renderExtra?.(def, p)}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** Integer box that can be cleared/retyped freely; commits a valid value on
 *  Enter / blur (or as soon as the typed text is valid), reverts otherwise. */
function BarsInput({ value, min, max, onCommit, testId }: { value: number; min: number; max: number; onCommit: (v: number) => void; testId: string }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => { setDraft(String(value)); }, [value]);
  const parse = (s: string) => { const v = parseInt(s, 10); return Number.isFinite(v) && v >= min && v <= max ? v : null; };
  const commit = () => { const v = parse(draft); if (v == null) setDraft(String(value)); else if (v !== value) onCommit(v); };
  return (
    <input
      type="number" min={min} max={max} step={1}
      value={draft}
      onChange={(e) => { setDraft(e.target.value); const v = parse(e.target.value); if (v != null && v !== value) onCommit(v); }}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") { commit(); (e.target as HTMLInputElement).blur(); } }}
      className="w-12 h-5 px-1 bg-background border border-border rounded text-[10px] text-foreground"
      data-testid={testId}
    />
  );
}

export default function IndicatorsPanel<Id extends number | string>({
  panes,
  indicatorsMap,
  activePaneId,
  onSelectPane,
  onChangeIndicators,
  onApplyToAllPanes,
  onCopyIndicatorToPane,
  onClose,
  frequency,
  chipsOpts,
  extraSections,
  supportsPatterns = true,
  patternsScope,
  applyAllMode,
}: IndicatorsPanelProps<Id>) {
  // Per-section collapse state — empty set means every section is expanded (default).
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => new Set());
  useExpandedSync("indicators-sections", collapsedSections, setCollapsedSections);
  const isCollapsed = (name: string) => collapsedSections.has(name);
  const toggleSection = (name: string) =>
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  const allCollapsed = INDICATOR_SECTIONS.every((s) => collapsedSections.has(s));
  const toggleAll = () =>
    setCollapsedSections(allCollapsed ? new Set() : new Set(INDICATOR_SECTIONS));

  // When on, every indicator toggle mirrors to ALL panes (a live "select all"),
  // not just the one shown in the pane selector. Auto-disabled with a single pane.
  const [applyToAllLocal, setApplyToAllLocal] = useState(false);
  const applyToAll = applyAllMode ? applyAllMode.on : applyToAllLocal;
  const setApplyToAll = (on: boolean) => (applyAllMode ? applyAllMode.onChange(on) : setApplyToAllLocal(on));

  const selectedPaneId = activePaneId ?? (panes.length > 0 ? panes[0].id : null);
  const activeIndicators = selectedPaneId !== null ? (indicatorsMap[selectedPaneId] || {}) : {};

  // Select values are strings — resolve back to the host's id type (which may
  // be numeric or string) by matching against the pane list.
  const paneById = (v: string): Id | undefined => panes.find((p) => String(p.id) === v)?.id;

  const setActiveIndicators = (indicators: ActiveIndicators) => {
    if (selectedPaneId === null) return;
    if (applyToAll && panes.length > 1) {
      onApplyToAllPanes(indicators);
    } else {
      onChangeIndicators(selectedPaneId, indicators);
    }
  };

  const activeTicker = panes.find((p) => p.id === selectedPaneId)?.ticker ?? null;

  // Per-instance MA line props for MaRow. Each MA type holds a LIST of
  // {period, freq} instances (so the same period can appear at more than one
  // frequency — e.g. SMA 200 daily AND SMA 200 weekly). Writes the per-instance
  // `maLines` map (source of truth) and keeps the legacy period field in sync so
  // the on/off switch and any legacy readers still work. See getMaLines/setMaLines.
  const maLinesProps = (key: MaKey) => ({
    lines: getMaLines(activeIndicators, key),
    onChangeLines: (lines: MaLine[]) => setActiveIndicators(setMaLines(activeIndicators, key, lines)),
    frequency,
  });

  // Copy the current pane's indicators to every pane (one-time, atomic).
  // Cloned so the targets never share this pane's nested config objects.
  const copyToAll = () => {
    onApplyToAllPanes(cloneIndicators(activeIndicators));
  };

  const applyHint = applyToAll && panes.length > 1 ? " to ALL panes" : "";

  // Mean/std band local state
  const meanCfg = activeIndicators.mean;
  const [meanRolling, setMeanRolling] = useState(meanCfg?.rolling ?? false);
  const [meanPeriod, setMeanPeriod] = useState(meanCfg?.period ?? 200);
  const [rsiPeriod, setRsiPeriod] = useState(
    typeof activeIndicators.rsi === "number" ? activeIndicators.rsi : 14
  );
  // New indicator local state
  const [bbPeriod, setBbPeriod] = useState(activeIndicators.bollinger?.period ?? 20);
  const [bbMult, setBbMult] = useState(activeIndicators.bollinger?.mult ?? 2);
  const [atrPeriod, setAtrPeriod] = useState(typeof activeIndicators.atr === "number" ? activeIndicators.atr : 14);
  const [rocPeriod, setRocPeriod] = useState(typeof activeIndicators.roc === "number" ? activeIndicators.roc : 12);
  const [stochK, setStochK] = useState(activeIndicators.stochastic?.kPeriod ?? 14);
  const [stochD, setStochD] = useState(activeIndicators.stochastic?.dPeriod ?? 3);
  const [fractalN, setFractalN] = useState(activeIndicators.fractalLines?.n ?? 10);

  // Update fractal-lines config. anchorDate: undefined = keep current, null = clear (live), string = set.
  const updateFractal = (
    on: boolean,
    n?: number,
    anchorDate?: string | null,
    timeframe?: "daily" | "weekly" | "monthly",
  ) => {
    if (!on) {
      setActiveIndicators({ ...activeIndicators, fractalLines: undefined });
      return;
    }
    const cur = activeIndicators.fractalLines;
    const nextAnchor =
      anchorDate === undefined ? cur?.anchorDate : anchorDate === null ? undefined : anchorDate;
    setActiveIndicators({
      ...activeIndicators,
      fractalLines: { n: n ?? fractalN, anchorDate: nextAnchor, timeframe: timeframe ?? cur?.timeframe },
    });
  };

  const updateMean = (
    on: boolean,
    rolling?: boolean,
    period?: number,
    bandOpacity?: number,
    shade?: boolean,
  ) => {
    const r = rolling ?? meanRolling;
    const p = period ?? meanPeriod;
    setActiveIndicators({
      ...activeIndicators,
      mean: on
        ? {
            rolling: r,
            period: p,
            bandOpacity: bandOpacity ?? meanCfg?.bandOpacity,
            shade: shade ?? meanCfg?.shade,
          }
        : undefined,
    });
  };

  return (
    <ResizableSidebar storageKey="charts-indicators-width" defaultWidth={260}>
      <div className="flex items-center justify-between px-3 py-2 border-b border-border">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-3.5 h-3.5 text-primary" />
          <span className="text-xs font-semibold">Indicators</span>
          <HintExplainer id="shared-ind-rows" />
        </div>
        <div className="flex items-center gap-1">
          <Hinted id="shared-ind-collapse-all" hint={indHint("shared-ind-collapse-all", allCollapsed ? "All sections collapsed now — click expands them." : "Click collapses every section.")}><Button
            variant="ghost"
            size="sm"
            className="h-6 px-1.5 text-[10px] gap-1"
            onClick={toggleAll}
            data-testid="collapse-all-indicators"
          >
            {allCollapsed ? <ChevronsUpDown className="w-3.5 h-3.5" /> : <ChevronsDownUp className="w-3.5 h-3.5" />}
          </Button></Hinted>
          <Hinted id="shared-ind-close"><Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={onClose}>
            <X className="w-3.5 h-3.5" />
          </Button></Hinted>
        </div>
      </div>

      {/* ───── Pane selector ───── */}
      {panes.length > 0 && (
        <div className="px-3 pt-3 space-y-1.5">
          <div className="flex items-center gap-1.5">
            <Label className="text-[10px] text-muted-foreground font-semibold uppercase tracking-wider">Apply to pane</Label>
            <HintExplainer id="shared-ind-pane-select" />
          </div>
          <div className="flex flex-wrap gap-1">
            <Select
              value={selectedPaneId !== null ? String(selectedPaneId) : ""}
              onValueChange={(v) => {
                const id = paneById(v);
                if (id !== undefined) onSelectPane(id);
              }}
            >
              <Hinted id="shared-ind-pane-select" hint={indHint("shared-ind-pane-select", `${panes.length} pane(s) on this surface${selectedPaneId !== null ? `; editing ${panes.find((p) => p.id === selectedPaneId)?.label || `Pane ${selectedPaneId}`}` : ""}.`)}><SelectTrigger className="h-7 text-[11px] flex-1 min-w-[7rem]" data-testid="indicator-pane-select">
                <SelectValue />
              </SelectTrigger></Hinted>
              <SelectContent>
                {panes.map((p) => {
                  // Count of active indicators per pane, so the list shows which
                  // panes carry any without selecting each one. Hover lists them.
                  const names = indicatorBadges(indicatorsMap[p.id], chipsOpts).map((b) => b.label);
                  return (
                    <SelectItem
                      key={p.id}
                      value={String(p.id)}
                      title={names.length ? `${names.length} active: ${names.join(", ")}` : "No indicators"}
                      data-testid={`indicator-pane-option-${p.id}`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <span>{p.label || `Pane ${p.id}`}</span>
                        {names.length > 0 && (
                          <span
                            className="rounded bg-primary/15 px-1 text-[9px] font-medium leading-4 text-primary"
                            data-testid={`indicator-pane-count-${p.id}`}
                          >
                            {names.length}
                          </span>
                        )}
                      </span>
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
            {panes.length > 1 && (
              <Hinted id="shared-ind-copy-all" hint={indHint("shared-ind-copy-all", `Writes to the other ${panes.length - 1} pane(s) now.`)}><Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-[10px] gap-1 flex-shrink-0"
                onClick={copyToAll}
                data-testid="copy-indicators-to-all"
              >
                <Copy className="w-3 h-3" />
                All
              </Button></Hinted>
            )}
            {panes.length > 1 && selectedPaneId !== null && (
              <Select value="" onValueChange={(v) => {
                const id = paneById(v);
                if (id !== undefined) onChangeIndicators(id, cloneIndicators(activeIndicators));
              }}>
                <Hinted id="shared-ind-copy-to"><SelectTrigger className="h-7 w-auto px-2 text-[10px] gap-1 flex-shrink-0" data-testid="copy-indicators-to-pane">
                  <Copy className="w-3 h-3" />
                  <span>To…</span>
                </SelectTrigger></Hinted>
                <SelectContent>
                  {panes.filter((p) => p.id !== selectedPaneId).map((p) => (
                    <SelectItem key={p.id} value={String(p.id)} data-testid={`copy-set-to-${p.id}`}>{p.label || `Pane ${p.id}`}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          {/* Active-indicator chips for the selected pane — same component as
              the Charts sidebar / Pairs panel (show/hide, hover ✕ delete,
              ⋮ menu w/ solo + labels/px-line, clear-all). Self-contained via
              setActiveIndicators, so every host of this panel (Charts,
              Correlation, Macro) gets them for free. */}
          <IndicatorChipsRow
            ind={activeIndicators}
            idKey={`panel-${selectedPaneId ?? "none"}`}
            opts={chipsOpts}
            className="flex flex-wrap gap-0.5 pt-1"
            onToggleSubChart={(t) => {
              const hidden = activeIndicators.hiddenSubCharts ?? [];
              const next = hidden.includes(t) ? hidden.filter((x) => x !== t) : [...hidden, t];
              setActiveIndicators({ ...activeIndicators, hiddenSubCharts: next.length ? next : undefined });
            }}
            onDelete={(del) => setActiveIndicators(deleteIndicatorBadge(activeIndicators, del))}
            onBadgeChrome={(del, patch) => setActiveIndicators(setBadgeChrome(activeIndicators, del, patch))}
            onSetHiddenSubCharts={(h) => setActiveIndicators({ ...activeIndicators, hiddenSubCharts: h?.length ? h : undefined })}
            onClearIndicators={() => setActiveIndicators({})}
          />
          {panes.length > 1 && (
            <label
              className="flex items-center gap-2 pt-0.5 cursor-pointer select-none"
            >
              <Hinted id="shared-ind-apply-all" hint={indHint("shared-ind-apply-all", applyToAll ? `On — every change goes to all ${panes.length} panes.` : "Off — changes go to the selected pane only.")}><Switch
                checked={applyToAll}
                onCheckedChange={setApplyToAll}
                className="scale-90"
                data-testid="apply-indicators-to-all-toggle"
              /></Hinted>
              <span className={`text-[10px] ${applyToAll ? "text-primary font-medium" : "text-muted-foreground"}`}>
                {applyAllMode
                  ? (applyToAll ? applyAllMode.onLabel : applyAllMode.label)
                  : (applyToAll ? `Applying to all ${panes.length} panes` : "Apply to all panes")}
              </span>
            </label>
          )}
        </div>
      )}

      <div className="p-3 space-y-4">
        {/* Hover lookback-window lines */}
        {(() => {
          // Live "N of M" — per-indicator W buttons (MA rows, instance rows,
          // Mean, pane overlays) turn single lines off; all/none flip them all.
          const lb = buildLookbackEntries(activeIndicators, { chartFreq: frequency, colors: {} });
          const ovlTotal = (activeIndicators.indicatorOverlays ?? []).filter((o) => PANE_OVERLAY_TYPES.has(o.type)).length;
          const ovlOff = (activeIndicators.indicatorOverlays ?? []).filter((o) => PANE_OVERLAY_TYPES.has(o.type) && o.lookbackOff).length;
          const total = lb.total + ovlTotal;
          const shown = total - lb.off - ovlOff;
          const masterOn = activeIndicators.showLookbackWindow !== false;
          return (
            <div className="flex items-center gap-2 flex-wrap" data-testid="lookback-window-row" data-lookback-shown={shown} data-lookback-total={total}>
              <label
                className="flex items-center gap-2 cursor-pointer select-none"
              >
                <Hinted id="shared-ind-lookback-master" hint={indHint("shared-ind-lookback-master", `${masterOn ? "On" : "Off"} — ${shown} of ${total} possible line(s) drawing now.`)}><Switch
                  checked={masterOn}
                  onCheckedChange={(on) => setActiveIndicators({ ...activeIndicators, showLookbackWindow: on ? undefined : false })}
                  className="scale-90"
                  data-testid="toggle-lookback-window"
                /></Hinted>
                <span className="text-[10px] text-muted-foreground">
                  Lookback window lines on hover
                  {total > 0 && <span className="ml-1 text-muted-foreground dark:text-muted-foreground/85" data-testid="lookback-count">· {shown} of {total}</span>}
                </span>
              </label>
              <HintExplainer id="shared-ind-lookback-master" />
              {total > 0 && masterOn && (
                <span className="flex items-center gap-1 text-[9px] text-muted-foreground dark:text-muted-foreground/85">
                  <Hinted id="shared-ind-lookback-all" hint={indHint("shared-ind-lookback-all", shown === total ? "Every line is already on." : `${total - shown} line(s) are turned off now.`)}><button
                    type="button"
                    className={`underline-offset-2 ${shown === total ? "opacity-40" : "hover:underline hover:text-foreground"}`}
                    disabled={shown === total}
                    onClick={() => setActiveIndicators(setAllLookbackOff(activeIndicators, false))}
                    data-testid="lookback-all"
                  >
                    all
                  </button></Hinted>
                  /
                  <Hinted id="shared-ind-lookback-none" hint={indHint("shared-ind-lookback-none", shown === 0 ? "Every line is already off." : `${shown} line(s) are on now.`)}><button
                    type="button"
                    className={`underline-offset-2 ${shown === 0 ? "opacity-40" : "hover:underline hover:text-foreground"}`}
                    disabled={shown === 0}
                    onClick={() => setActiveIndicators(setAllLookbackOff(activeIndicators, true))}
                    data-testid="lookback-none"
                  >
                    none
                  </button></Hinted>
                </span>
              )}
              {masterOn && (
                <label
                  className="flex items-center gap-1.5 cursor-pointer select-none basis-full pl-0.5"
                >
                  <Hinted id="shared-ind-lookback-mirror" hint={indHint("shared-ind-lookback-mirror", `${activeIndicators.lookbackMirror !== false ? "On" : "Off"} now.`)}><Switch
                    checked={activeIndicators.lookbackMirror !== false}
                    onCheckedChange={(on) => {
                      // Default ON: absent = on, false = off (like the master switch).
                      const next = { ...activeIndicators };
                      if (on) delete next.lookbackMirror; else next.lookbackMirror = false;
                      setActiveIndicators(next);
                    }}
                    className="scale-75"
                    data-testid="toggle-lookback-mirror"
                  /></Hinted>
                  <span className="text-[10px] text-muted-foreground dark:text-muted-foreground/85">Also on indicator sub-panes</span>
                </label>
              )}
            </div>
          );
        })()}

        {/* ───── Indicator Sets ───── */}
        <SectionHeader
          title="Indicator Sets"
          collapsed={isCollapsed("Indicator Sets")}
          onToggle={() => toggleSection("Indicator Sets")}
        />
        {!isCollapsed("Indicator Sets") && (
          <IndicatorSetsSection
            activeIndicators={activeIndicators}
            onApply={setActiveIndicators}
            applyHint={applyHint}
          />
        )}

        {/* ───── Pattern Recognition ───── */}
        {supportsPatterns && selectedPaneId !== null && (
          <PatternsPanel paneId={patternsScope ? `${patternsScope}:${selectedPaneId}` : selectedPaneId} />
        )}

        {/* ───── Moving Averages ───── */}
        <SectionHeader
          title="Moving Averages"
          collapsed={isCollapsed("Moving Averages")}
          onToggle={() => toggleSection("Moving Averages")}
        />

        {!isCollapsed("Moving Averages") && (
          <>
            <MaRow
              label="SMA"
              presets={[20, 50, 100, 200]}
              defaultLen={50}
              {...maLinesProps("sma")}
            />

            <MaRow
              label="EMA"
              presets={[9, 21, 50, 100]}
              defaultLen={21}
              {...maLinesProps("ema")}
            />

            <MaRow
              label="HMA"
              presets={[9, 20, 50, 100]}
              defaultLen={20}
              {...maLinesProps("hma")}
            />

            <MaRow
              label="WMA"
              presets={[9, 20, 50, 100]}
              defaultLen={20}
              {...maLinesProps("wma")}
            />

            <MaRow
              label="DEMA"
              presets={[9, 21, 50, 100]}
              defaultLen={21}
              {...maLinesProps("dema")}
            />

            <MaRow
              label="TEMA"
              presets={[9, 21, 50, 100]}
              defaultLen={21}
              {...maLinesProps("tema")}
            />

            <MaRow
              label="KAMA"
              presets={[10, 20, 50, 100]}
              defaultLen={20}
              {...maLinesProps("kama")}
            />

            <MaRow
              label="FRAMA"
              presets={[16, 26, 50, 100]}
              defaultLen={26}
              {...maLinesProps("frama")}
            />

            <MaRow
              label="T3"
              presets={[5, 10, 21, 50]}
              defaultLen={10}
              {...maLinesProps("t3")}
            />

            <MaRow
              label="ALMA"
              presets={[9, 21, 50, 100]}
              defaultLen={21}
              {...maLinesProps("alma")}
            />

            <MaRow
              label="LSMA"
              presets={[14, 25, 50, 100]}
              defaultLen={25}
              {...maLinesProps("lsma")}
            />

            <MaRow
              label="SLSMA"
              presets={[14, 25, 50, 100]}
              defaultLen={25}
              {...maLinesProps("slsma")}
            />

            <FindBestMAPanel
              ticker={activeTicker}
              activeIndicators={activeIndicators}
              onChangeIndicators={setActiveIndicators}
            />
          </>
        )}

        {/* ───── Oscillators ───── */}
        <div className="border-t border-border pt-3">
          <SectionHeader
            title="Oscillators"
            collapsed={isCollapsed("Oscillators")}
            onToggle={() => toggleSection("Oscillators")}
            className="mb-3"
          />

          {!isCollapsed("Oscillators") && (<>
          {/* RSI — instance rows: each row = period + freq + pane, so RSI 14
              daily and RSI 14 weekly can run at once (see indicatorInstances) */}
          <BuiltinInstanceSection
            frequency={frequency}
            indKey="rsi"
            title={chartsName("builtin:rsi", "RSI")}
            activeIndicators={activeIndicators}
            onChange={setActiveIndicators}
            presets={[7, 14, 21]}
          />

          <BuiltinInstanceSection
            frequency={frequency}
            indKey="macd"
            title={chartsName("builtin:macd", "MACD")}
            activeIndicators={activeIndicators}
            onChange={setActiveIndicators}
            className="mt-3"
          />

          <BuiltinInstanceSection
            frequency={frequency}
            indKey="stochastic"
            title={chartsName("builtin:stochastic", "Stochastic")}
            activeIndicators={activeIndicators}
            onChange={setActiveIndicators}
            className="mt-3"
          />

          <BuiltinInstanceSection
            frequency={frequency}
            indKey="roc"
            title={chartsName("builtin:roc", "ROC (Rate of Change)")}
            activeIndicators={activeIndicators}
            onChange={setActiveIndicators}
            presets={[9, 12, 20, 50]}
            className="mt-3"
          />
          </>)}
        </div>

        {/* ───── Volatility ───── */}
        <div className="border-t border-border pt-3">
          <SectionHeader
            title="Volatility"
            collapsed={isCollapsed("Volatility")}
            onToggle={() => toggleSection("Volatility")}
            className="mb-3"
          />

          {!isCollapsed("Volatility") && (<>
          {/* Bollinger Bands — instance rows (period/σ × freq); overlay, so no
              pane dropdown. Two instances = two band sets (e.g. 20/2 + 50/2.5) */}
          <BuiltinInstanceSection
            frequency={frequency}
            indKey="bollinger"
            title={chartsName("builtin:bollinger", "Bollinger Bands")}
            activeIndicators={activeIndicators}
            onChange={setActiveIndicators}
            presets={[10, 20, 50]}
          />

          <BuiltinInstanceSection
            frequency={frequency}
            indKey="atr"
            title={chartsName("builtin:atr", "ATR")}
            activeIndicators={activeIndicators}
            onChange={setActiveIndicators}
            presets={[7, 14, 21]}
            className="mt-3"
          />
          </>)}
        </div>

        {/* ───── Overlays ───── */}
        <div className="border-t border-border pt-3">
          <SectionHeader
            title="Overlays"
            collapsed={isCollapsed("Overlays")}
            onToggle={() => toggleSection("Overlays")}
            className="mb-3"
          />

          {!isCollapsed("Overlays") && (<>
          {/* VWAP */}
          <div className="flex items-center justify-between gap-2">
            <div>
              <Label className="text-xs font-medium">{chartsName("builtin:vwap", "VWAP")}</Label>
              <p className="text-[10px] text-muted-foreground mt-0.5">20-bar, volume-weighted</p>
            </div>
            <Hinted id="shared-ind-vwap" hint={indHint("shared-ind-vwap", `${activeIndicators.vwap ? "On" : "Off"} now.`)}><Switch
              checked={!!activeIndicators.vwap}
              onCheckedChange={(on) =>
                setActiveIndicators({ ...activeIndicators, vwap: on || undefined })
              }
              data-testid="toggle-vwap"
            /></Hinted>
          </div>
          </>)}
        </div>

        {/* ───── Volume ───── */}
        <div className="border-t border-border pt-3">
          <SectionHeader
            title="Volume"
            collapsed={isCollapsed("Volume")}
            onToggle={() => toggleSection("Volume")}
            className="mb-3"
          />

          {!isCollapsed("Volume") && (<>
          {/* OBV — parameterless; instances differ by freq/pane */}
          <BuiltinInstanceSection
            frequency={frequency}
            indKey="obv"
            title={chartsName("builtin:obv", "OBV")}
            activeIndicators={activeIndicators}
            onChange={setActiveIndicators}
          />
          </>)}
        </div>

        {/* ───── Trend ───── */}
        <div className="border-t border-border pt-3">
          <SectionHeader
            title="Trend"
            collapsed={isCollapsed("Trend")}
            onToggle={() => toggleSection("Trend")}
            className="mb-3"
          />

          {!isCollapsed("Trend") && (<>
          {/* Heikin-Ashi with smoothing */}
          <HeikinAshiControls
            activeIndicators={activeIndicators}
            onChangeIndicators={setActiveIndicators}
          />

          {/* HA Color-Change Signals */}
          <div className="flex items-center justify-between mt-3">
            <div>
              <Label className="text-xs font-medium">HA Signals</Label>
              <p className="text-[10px] text-muted-foreground mt-0.5">
                <span className="text-green-400">▲</span> / <span className="text-red-400">▼</span> arrows on color flips
              </p>
            </div>
            <Hinted id="shared-ind-ha-signals" hint={indHint("shared-ind-ha-signals", `${activeIndicators.haSignals ? "On" : "Off"} now.`)}><Switch
              checked={!!activeIndicators.haSignals}
              onCheckedChange={(on) =>
                setActiveIndicators({ ...activeIndicators, haSignals: on || undefined })
              }
              data-testid="toggle-ha-signals"
            /></Hinted>
          </div>

          {/* Fractal Trendlines (DojiEmoji auto-trendline MTF, lib/fractalTrendlines) */}
          <div className="space-y-2 mt-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <Label className="text-xs font-medium">{chartsName("builtin:fractalLines", "Fractal Trendlines")}</Label>
                <p className="text-[10px] text-muted-foreground mt-0.5">
                  <span className="text-red-400">R</span> /{" "}
                  <span className="text-green-400">S</span> trendlines from last 2 fractal pivots
                </p>
              </div>
              <Hinted id="shared-ind-fractal" hint={indHint("shared-ind-fractal", `${activeIndicators.fractalLines !== undefined ? `On — n = ${activeIndicators.fractalLines.n}, ${activeIndicators.fractalLines.timeframe ?? "daily"} pivots${activeIndicators.fractalLines.anchorDate ? `, as of ${activeIndicators.fractalLines.anchorDate}` : ""}` : "Off"} now.`)}><Switch
                checked={activeIndicators.fractalLines !== undefined}
                onCheckedChange={(on) => updateFractal(on)}
                data-testid="toggle-fractal-lines"
              /></Hinted>
            </div>

            {activeIndicators.fractalLines !== undefined && (<>
              {/* Fractal period n */}
              <div className="flex gap-1 items-center">
                <span className="text-[10px] text-muted-foreground w-12">Period</span>
                {[5, 10, 20].map((p) => (
                  <Hinted key={p} id="shared-ind-fractal-period" hint={indHint("shared-ind-fractal-period", `n = ${p}${fractalN === p ? " (current)" : ""}.`)}><Button
                    variant={fractalN === p ? "default" : "secondary"}
                    size="sm"
                    className="h-6 px-2 text-[10px] flex-1"
                    onClick={() => {
                      setFractalN(p);
                      updateFractal(true, p);
                    }}
                  >
                    {p}
                  </Button></Hinted>
                ))}
                <Hinted id="shared-ind-fractal-period-input" hint={indHint("shared-ind-fractal-period-input", `Current n = ${fractalN}.`)}><Input
                  type="number"
                  placeholder="#"
                  className="h-6 w-14 text-[10px] px-1.5"
                  min={2}
                  max={100}
                  value={fractalN}
                  onChange={(e) => {
                    const n = parseInt(e.target.value);
                    if (Number.isFinite(n) && n >= 2 && n <= 100) {
                      setFractalN(n);
                      updateFractal(true, n);
                    }
                  }}
                  data-testid="custom-fractal-period"
                /></Hinted>
              </div>

              {/* Timeframe: detect pivots on daily, weekly, or monthly bars */}
              <div className="flex gap-1 items-center">
                <span className="text-[10px] text-muted-foreground w-12">Timeframe</span>
                {(["daily", "weekly", "monthly"] as const).map((tf) => (
                  <Hinted key={tf} id="shared-ind-fractal-tf" hint={indHint("shared-ind-fractal-tf", `${tf === "daily" ? "Daily bars" : tf === "weekly" ? "Weekly resampled bars" : "Monthly resampled bars"}${(activeIndicators.fractalLines?.timeframe ?? "daily") === tf ? " (current)" : ""}.`)}><Button
                    variant={(activeIndicators.fractalLines?.timeframe ?? "daily") === tf ? "default" : "secondary"}
                    size="sm"
                    className="h-6 px-2 text-[10px] flex-1"
                    onClick={() => updateFractal(true, undefined, undefined, tf)}
                    data-testid={`panel-fractal-tf-${tf}`}
                  >
                    {tf === "daily" ? "Daily" : tf === "weekly" ? "Weekly" : "Monthly"}
                  </Button></Hinted>
                ))}
              </div>

              {/* As-of anchor date */}
              <div className="flex gap-1 items-center">
                <span className="text-[10px] text-muted-foreground w-12">As of</span>
                <Hinted id="shared-ind-asof-date" span className="flex-1 min-w-0" hint={indHint("shared-ind-asof-date", `Fractal Trendlines: ${activeIndicators.fractalLines.anchorDate ? `replaying as of ${activeIndicators.fractalLines.anchorDate}` : "live (latest bar)"} now.`)}><DateInput
                  wrapperClassName="flex-1"
                  className="h-6 text-[10px] px-1.5 flex-1"
                  value={activeIndicators.fractalLines.anchorDate ?? ""}
                  onChange={(v) => updateFractal(true, undefined, v || null)}
                  data-testid="fractal-anchor-date"
                /></Hinted>
                <Hinted id="shared-ind-asof-latest"><Button
                  variant="secondary"
                  size="sm"
                  className="h-6 px-2 text-[10px]"
                  onClick={() => updateFractal(true, undefined, null)}
                  disabled={!activeIndicators.fractalLines.anchorDate}
                >
                  Latest
                </Button></Hinted>
              </div>

              <p className="text-[10px] text-muted-foreground">
                Tip: pick the <span className="font-medium">As-of Anchor</span> draw tool,
                then click a candle to set the as-of date (also anchors Trendlines v2 when it is on).
              </p>
            </>)}
          </div>

          {/* Main lines only — declutters Trendlines v2 / S/R / patterns (default ON) */}
          <div className="flex items-center justify-between mt-3">
            <div>
              <Label className="text-xs font-medium">Main lines only</Label>
              <p className="text-[10px] text-muted-foreground mt-0.5">
                Up to 3 <span className="text-green-400">S</span> + 3 <span className="text-red-400">R</span> trendlines · 2 <span className="text-green-400">S</span> + 2 <span className="text-red-400">R</span> levels near price · 2 patterns, with ▲/▼ at breaks in the last {activeIndicators.keyLookbackBars ?? 20} bars
              </p>
              {activeIndicators.keyLinesOnly !== false && (
                <label className="flex items-center gap-1 mt-1 text-[10px] text-muted-foreground">
                  Breaks in last
                  <Hinted id="shared-ind-key-lookback" span hint={indHint("shared-ind-key-lookback", `Current window: ${activeIndicators.keyLookbackBars ?? 20} bars.`)}><BarsInput
                    value={activeIndicators.keyLookbackBars ?? 20}
                    min={1} max={500}
                    onCommit={(v) => setActiveIndicators({ ...activeIndicators, keyLookbackBars: v === 20 ? undefined : v })}
                    testId="key-lines-lookback"
                  /></Hinted>
                  bars
                </label>
              )}
            </div>
            <Hinted id="shared-ind-key-lines" hint={indHint("shared-ind-key-lines", `${activeIndicators.keyLinesOnly !== false ? `On — breaks in the last ${activeIndicators.keyLookbackBars ?? 20} bars` : "Off — every detected line and pattern shows"} now.`)}><Switch
              checked={activeIndicators.keyLinesOnly !== false}
              onCheckedChange={(on) => setActiveIndicators({ ...activeIndicators, keyLinesOnly: on ? undefined : false })}
              data-testid="toggle-key-lines-only"
            /></Hinted>
          </div>
          <Hinted id="shared-ind-scan-link"><button
            type="button"
            className="mt-1 text-[10px] text-primary hover:underline"
            onClick={() => { window.location.hash = "#/levels"; }}
            data-testid="key-lines-scan-link"
          >
            Scan all stocks for breaks →
          </button></Hinted>

          {/* Trendlines v2 — TradingView "Trend Lines v2" port (lib/tvTrendlines) */}
          <div className="flex items-center justify-between mt-3">
            <div>
              <Label className="text-xs font-medium">{chartsName("builtin:autoTrendlines", "Trendlines v2")}</Label>
              <p className="text-[10px] text-muted-foreground mt-0.5">
                Trendlines v2 — rising <span className="text-green-400">S</span> / falling <span className="text-red-400">R</span> through the last {activeIndicators.autoTrendlineCfg?.pivotCount ?? 3} pivots
              </p>
              {activeIndicators.autoTrendlines && (
                <div className="flex items-center gap-3 mt-1 text-[10px] text-muted-foreground">
                  <label className="flex items-center gap-1">
                    Pivot period
                    <Hinted id="shared-ind-tl2-pivot-period" span hint={indHint("shared-ind-tl2-pivot-period", `Current: ${activeIndicators.autoTrendlineCfg?.pivotPeriod ?? 20} bars each side (2–100; 20 = indicator default).`)}><BarsInput
                      value={activeIndicators.autoTrendlineCfg?.pivotPeriod ?? 20}
                      min={2} max={100}
                      onCommit={(v) => setActiveIndicators({ ...activeIndicators, autoTrendlineCfg: { ...(activeIndicators.autoTrendlineCfg ?? {}), pivotPeriod: v === 20 ? undefined : v } })}
                      testId="auto-tl-pivot-period"
                    /></Hinted>
                  </label>
                  <label className="flex items-center gap-1">
                    Pivots
                    <Hinted id="shared-ind-tl2-pivot-count" span hint={indHint("shared-ind-tl2-pivot-count", `Current: last ${activeIndicators.autoTrendlineCfg?.pivotCount ?? 3} pivots per side (2–6; default 3).`)}><BarsInput
                      value={activeIndicators.autoTrendlineCfg?.pivotCount ?? 3}
                      min={2} max={6}
                      onCommit={(v) => setActiveIndicators({ ...activeIndicators, autoTrendlineCfg: { ...(activeIndicators.autoTrendlineCfg ?? {}), pivotCount: v === 3 ? undefined : v } })}
                      testId="auto-tl-pivot-count"
                    /></Hinted>
                  </label>
                </div>
              )}
              {activeIndicators.autoTrendlines && (
                <div className="flex gap-1 items-center mt-1">
                  <span className="text-[10px] text-muted-foreground w-12">As of</span>
                  <Hinted id="shared-ind-asof-date" span className="flex-1 min-w-0" hint={indHint("shared-ind-asof-date", `Trendlines v2: ${activeIndicators.autoTrendlineCfg?.anchorDate ? `replaying as of ${activeIndicators.autoTrendlineCfg.anchorDate}` : "live (latest bar)"} now.`)}><DateInput
                    wrapperClassName="flex-1"
                    className="h-6 text-[10px] px-1.5 flex-1"
                    value={activeIndicators.autoTrendlineCfg?.anchorDate ?? ""}
                    onChange={(v) => setActiveIndicators({ ...activeIndicators, autoTrendlineCfg: { ...(activeIndicators.autoTrendlineCfg ?? {}), anchorDate: v || undefined } })}
                    data-testid="auto-tl-anchor-date"
                  /></Hinted>
                  <Hinted id="shared-ind-asof-latest"><Button
                    variant="secondary"
                    size="sm"
                    className="h-6 px-2 text-[10px]"
                    onClick={() => setActiveIndicators({ ...activeIndicators, autoTrendlineCfg: { ...(activeIndicators.autoTrendlineCfg ?? {}), anchorDate: undefined } })}
                    disabled={!activeIndicators.autoTrendlineCfg?.anchorDate}
                    data-testid="auto-tl-anchor-latest"
                  >
                    Latest
                  </Button></Hinted>
                </div>
              )}
            </div>
            <Hinted id="shared-ind-tl2" hint={indHint("shared-ind-tl2", `${activeIndicators.autoTrendlines ? `On — pivot period ${activeIndicators.autoTrendlineCfg?.pivotPeriod ?? 20}, last ${activeIndicators.autoTrendlineCfg?.pivotCount ?? 3} pivots` : "Off"} now.`)}><Switch
              checked={!!activeIndicators.autoTrendlines}
              onCheckedChange={(on) => setActiveIndicators({ ...activeIndicators, autoTrendlines: on || undefined })}
              data-testid="toggle-auto-trendlines"
            /></Hinted>
          </div>

          {/* Horizontal Support / Resistance levels */}
          <div className="flex items-center justify-between mt-3">
            <div>
              <Label className="text-xs font-medium">{chartsName("builtin:srLevels", "S/R Levels")}</Label>
              <p className="text-[10px] text-muted-foreground mt-0.5">
                Horizontal support / resistance zones
              </p>
            </div>
            <Hinted id="shared-ind-sr" hint={indHint("shared-ind-sr", `${activeIndicators.srLevels ? "On" : "Off"} now.`)}><Switch
              checked={!!activeIndicators.srLevels}
              onCheckedChange={(on) => setActiveIndicators({ ...activeIndicators, srLevels: on || undefined })}
              data-testid="toggle-sr-levels"
            /></Hinted>
          </div>

          {/* Fibonacci retracement levels */}
          <div className="flex items-center justify-between mt-3">
            <div>
              <Label className="text-xs font-medium">{chartsName("builtin:fibLevels", "Fibonacci Levels")}</Label>
              <p className="text-[10px] text-muted-foreground mt-0.5">
                Swing retracements (0–100%) + 127.2/161.8/261.8% extensions
              </p>
            </div>
            <Hinted id="shared-ind-fib" hint={indHint("shared-ind-fib", `${activeIndicators.fibLevels ? "On" : "Off"} now.`)}><Switch
              checked={!!activeIndicators.fibLevels}
              onCheckedChange={(on) => setActiveIndicators({ ...activeIndicators, fibLevels: on || undefined })}
              data-testid="toggle-fib-levels"
            /></Hinted>
          </div>
          </>)}
        </div>

        {/* ───── More Indicators (registry-driven) ───── */}
        <div className="border-t border-border pt-3">
          <SectionHeader
            title="More Indicators"
            collapsed={isCollapsed("More Indicators")}
            onToggle={() => toggleSection("More Indicators")}
            className="mb-3"
          />
          {!isCollapsed("More Indicators") && (
            <RegistryIndicatorControls
              activeIndicators={activeIndicators}
              onChange={setActiveIndicators}
              frequency={frequency}
              renderExtra={(def, p) =>
                def.id === "autocorr" ? (
                  <AutocorrBestLagPanel
                    ticker={activeTicker}
                    frequency={frequency}
                    params={p}
                    indicatorFreq={activeIndicators.registry?.autocorr?.freq}
                    onApplyLag={(lag) => {
                      const cur = activeIndicators.registry?.autocorr ?? {};
                      const raw = cur.params?.lag;
                      // Multi-lag active → clicking a row ADDS that lag as a
                      // new line; single-lag → replace as before.
                      const next = Array.isArray(raw)
                        ? (raw.includes(lag) ? raw : [...raw, lag].sort((a, b) => a - b))
                        : lag;
                      setActiveIndicators({
                        ...activeIndicators,
                        registry: {
                          ...(activeIndicators.registry ?? {}),
                          autocorr: { ...cur, params: { ...(cur.params ?? {}), lag: next } },
                        },
                      });
                    }}
                  />
                ) : null
              }
              copyTargets={onCopyIndicatorToPane && selectedPaneId !== null
                ? panes.filter((p) => p.id !== selectedPaneId).map((p) => ({ id: p.id, label: p.label || `Pane ${p.id}` }))
                : undefined}
              onCopyIndicator={onCopyIndicatorToPane && selectedPaneId !== null
                ? (defId, target) => onCopyIndicatorToPane(defId, selectedPaneId, target as Id | "all")
                : undefined}
            />
          )}
        </div>

        {/* ───── Statistical ───── */}
        <div className="border-t border-border pt-3">
          <SectionHeader
            title="Statistical"
            collapsed={isCollapsed("Statistical")}
            onToggle={() => toggleSection("Statistical")}
            className="mb-3"
          />

          {!isCollapsed("Statistical") && (<>
          {/* Mean + Std Bands */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-xs font-medium">{chartsName("builtin:mean", "Mean ± Std Bands")}</Label>
              <div className="flex items-center gap-1">
                {meanCfg?.rolling && (
                  <Hinted id="shared-ind-lookback-w" hint={indHint("shared-ind-lookback-w", `Rolling Mean: ${activeIndicators.meanLookbackOff ? "hidden" : "shown"} now — window ${meanCfg.period} bars.`)}><button
                    type="button"
                    onClick={() => {
                      const next = { ...activeIndicators };
                      if (activeIndicators.meanLookbackOff) delete next.meanLookbackOff; else next.meanLookbackOff = true;
                      setActiveIndicators(next);
                    }}
                    className={`h-6 px-1 text-[9px] rounded border border-input ${activeIndicators.meanLookbackOff ? "opacity-40 line-through" : "text-muted-foreground"}`}
                    data-testid="mean-lookback"
                  >
                    W
                  </button></Hinted>
                )}
                <Hinted id="shared-ind-mean" hint={indHint("shared-ind-mean", `${meanCfg ? `On — ${meanCfg.rolling ? `rolling ${meanCfg.period}` : "static (whole series)"}` : "Off"} now.`)}><Switch
                  checked={meanCfg !== undefined}
                  onCheckedChange={(on) => updateMean(on)}
                  data-testid="toggle-mean"
                /></Hinted>
              </div>
            </div>

            {/* Rolling vs Static toggle */}
            <div className="flex gap-1">
              <Hinted id="shared-ind-mean-static"><Button
                variant={!meanRolling ? "default" : "secondary"}
                size="sm"
                className="h-6 px-3 text-[10px] flex-1"
                onClick={() => {
                  setMeanRolling(false);
                  if (meanCfg) updateMean(true, false);
                }}
              >
                Static
              </Button></Hinted>
              <Hinted id="shared-ind-mean-rolling"><Button
                variant={meanRolling ? "default" : "secondary"}
                size="sm"
                className="h-6 px-3 text-[10px] flex-1"
                onClick={() => {
                  setMeanRolling(true);
                  if (meanCfg) updateMean(true, true);
                }}
              >
                Rolling
              </Button></Hinted>
            </div>

            {/* Period selector */}
            <div className="flex flex-wrap gap-1 items-center">
              {[50, 100, 200, 500].map((p) => (
                <Hinted key={p} id="shared-ind-mean-period" hint={indHint("shared-ind-mean-period", `${p} bars${meanPeriod === p ? " (current)" : ""}.`)}><Button
                  variant={meanPeriod === p ? "default" : "secondary"}
                  size="sm"
                  className="h-6 px-2 text-[10px] flex-1"
                  onClick={() => {
                    setMeanPeriod(p);
                    if (meanCfg) updateMean(true, undefined, p);
                  }}
                >
                  {p}
                </Button></Hinted>
              ))}
              <Hinted id="shared-ind-mean-period-input" hint={indHint("shared-ind-mean-period-input", `Current: ${meanPeriod} bars.`)}><Input
                type="number"
                placeholder="#"
                className="h-6 w-14 text-[10px] px-1.5"
                min={10}
                onChange={(e) => {
                  const n = parseInt(e.target.value);
                  if (n >= 10) {
                    setMeanPeriod(n);
                    if (meanCfg) updateMean(true, undefined, n);
                  }
                }}
                data-testid="custom-mean-period"
              /></Hinted>
            </div>

            {/* Band opacity + rolling shade */}
            <div className="flex flex-wrap gap-1 items-center">
              <span className="text-[9px] text-muted-foreground w-14">Band opacity</span>
              {[0.4, 0.6, 0.8, 1].map((op) => (
                <Hinted key={op} id="shared-ind-mean-opacity" hint={indHint("shared-ind-mean-opacity", `${op * 100} %${(meanCfg?.bandOpacity ?? 0.8) === op ? " (current)" : ""}.`)}><Button
                  variant={(meanCfg?.bandOpacity ?? 0.8) === op ? "default" : "secondary"}
                  size="sm"
                  className="h-6 px-1.5 text-[10px] flex-1"
                  onClick={() => { if (meanCfg) updateMean(true, undefined, undefined, op); }}
                  data-testid={`mean-band-opacity-${op * 100}`}
                >
                  {op * 100}%
                </Button></Hinted>
              ))}
            </div>
            {meanRolling && (
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <Hinted id="shared-ind-mean-shade" hint={indHint("shared-ind-mean-shade", `${meanCfg?.shade !== false ? "On" : "Off"} now.`)}><Switch
                  checked={meanCfg?.shade !== false}
                  onCheckedChange={(on) => { if (meanCfg) updateMean(true, undefined, undefined, undefined, on); }}
                  className="scale-90"
                  data-testid="mean-band-shade"
                /></Hinted>
                <span className="text-[10px] text-muted-foreground">Shade band area</span>
              </label>
            )}
          </div>
          </>)}
        </div>

        <div className="border-t border-border pt-3">
          <p className="text-[10px] text-muted-foreground">
            MAs, Bollinger, and VWAP overlay the chart. RSI, MACD, ATR, ROC, Stochastic, and OBV render in sub-panes below. Select which pane to apply to above.
          </p>
        </div>

        {/* ───── Indicator Overlays ───── */}
        <IndicatorOverlays
          activeIndicators={activeIndicators}
          onChangeIndicators={setActiveIndicators}
          collapsed={isCollapsed("Indicator Overlays")}
          onToggle={() => toggleSection("Indicator Overlays")}
        />

        {/* Host-specific extras (e.g. Pairs hidden-sub-panes restore chips) */}
        {extraSections}

        {/* ───── Colors ───── */}
        <IndicatorColorEditor />
      </div>
    </ResizableSidebar>
  );
}

// ── Indicator Overlays (bundle oWe): overlay an MA-style indicator onto an active sub-chart indicator ──
const INDICATOR_OVERLAY_LABELS: Record<string, string> = {
  rsi: "RSI",
  macd: "MACD",
  ha: "Heikin-Ashi",
  atr: "ATR",
  roc: "ROC",
  stochastic: "Stochastic",
  obv: "OBV",
  ad: "A/D Line",
  cmf: "CMF",
};

const OVERLAY_TYPES: { value: string; label: string }[] = [
  // All 12 maEngine moving averages…
  { value: "sma", label: "SMA" },
  { value: "ema", label: "EMA" },
  { value: "wma", label: "WMA" },
  { value: "hma", label: "HMA" },
  { value: "dema", label: "DEMA" },
  { value: "tema", label: "TEMA" },
  { value: "kama", label: "KAMA" },
  { value: "frama", label: "FRAMA" },
  { value: "t3", label: "T3" },
  { value: "alma", label: "ALMA" },
  { value: "lsma", label: "LSMA" },
  { value: "slsma", label: "SLSMA" },
  // …plus indicator-on-indicator combos.
  { value: "bollinger", label: "Bollinger Bands" },
  { value: "meanband", label: "Rolling Mean ± σ" },
  { value: "stochastic", label: "Stochastic (StochRSI-style)" },
  { value: "rsi", label: "RSI (own pane)" },
  { value: "roc", label: "ROC (own pane)" },
  { value: "macd", label: "MACD (own pane)" },
  { value: "autocorr", label: "Autocorrelation (own pane)" },
  { value: "zscore", label: "Z-Score (own pane)" },
  { value: "pctrank", label: "Percentile Rank (own pane)" },
];

/** Window presets per overlay type — z/percentile want longer lookbacks. */
const overlayPeriodPresets = (type: string): number[] =>
  type === "zscore" || type === "pctrank" ? [20, 63, 126, 252] : [7, 14, 20, 50];

export function IndicatorOverlays({
  activeIndicators,
  onChangeIndicators,
  collapsed,
  onToggle,
}: {
  activeIndicators: ActiveIndicators;
  onChangeIndicators: (i: ActiveIndicators) => void;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const overlays = activeIndicators.indicatorOverlays || [];

  // Sources are sub-pane KEYS (one per instance pane group — "rsi",
  // "rsi#i2", …) so an overlay can target a specific RSI instance's pane.
  const availableSources: string[] = [];
  for (const baseId of ["rsi", "macd", "atr", "roc", "stochastic", "obv"]) {
    for (const g of instancePaneGroups(activeIndicators, baseId)) {
      availableSources.push(subChartKeyFor(baseId, g.group));
    }
  }
  // Registry sub-pane indicators (ADX, CCI, Autocorrelation, …) are sources too.
  for (const def of PANE_INDICATORS) {
    for (const g of instancePaneGroups(activeIndicators, def.id)) {
      availableSources.push(subChartKeyFor(def.id, g.group));
    }
  }
  // Chaining: overlay panes are sources too, up to MAX_OVERLAY_DEPTH levels
  // ("RSI on Z-score on ADX" = depth 2).
  for (const o of overlays) {
    if (PANE_OVERLAY_TYPES.has(o.type) && overlayDepth(o, overlays) < MAX_OVERLAY_DEPTH) availableSources.push(`ovl:${o.id}`);
  }

  const sourceLabel = (s: string) => {
    if (s.startsWith("ovl:")) {
      const o = overlays.find((x) => `ovl:${x.id}` === s);
      return o ? `↳ ${overlayPaneLabel(o, overlays)}` : s;
    }
    const hash = s.indexOf("#");
    const baseId = hash < 0 ? s : s.slice(0, hash);
    const base = INDICATOR_OVERLAY_LABELS[baseId] ?? getIndicatorDef(baseId)?.label ?? baseId;
    if (hash < 0) return base;
    // Disambiguate instance panes by their first instance ("RSI 14W").
    const group = s.slice(hash + 1);
    const inst = getInstances(activeIndicators, baseId).find((i) => effGroup(i) === group);
    return inst ? instanceLabel(baseId, inst) : base;
  };

  const [source, setSource] = useState(availableSources[0] || "");
  const [type, setType] = useState("sma");
  const [period, setPeriod] = useState(14);
  const [bbMult, setBbMult] = useState(2);
  const [dSmooth, setDSmooth] = useState(3);
  const [macdSlow, setMacdSlow] = useState(26);
  const [macdSignal, setMacdSignal] = useState(9);
  const [acLag, setAcLag] = useState(1);

  // Which output line of the source to compute on. Multi-line sources only
  // (ADX: ADX / +DI / −DI); defaults to the main line whenever the source changes.
  const sourceBase = source ? sourceBaseId(source, overlays) : "";
  const sourceOutputs = sourceBase ? indicatorOutputs(sourceBase) : [];
  const [line, setLine] = useState<string | undefined>(() => (sourceBase ? primaryLineKey(sourceBase) : undefined));
  useEffect(() => { setLine(sourceBase ? primaryLineKey(sourceBase) : undefined); }, [sourceBase]);

  // "Apply indicator to this…" from a sub-pane header: preselect that pane as
  // the source, open this section and bring it into view.
  const sectionRef = useRef<HTMLDivElement>(null);
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;
  const onToggleRef = useRef(onToggle);
  onToggleRef.current = onToggle;
  useEffect(() => {
    const apply = (r: { source: string } | null) => {
      if (!r) return;
      takeOverlaySourceRequest(); // consumed either way
      setSource(r.source);
      if (collapsedRef.current) onToggleRef.current();
      setTimeout(() => { try { sectionRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }); } catch {} }, 150);
    };
    apply(takeOverlaySourceRequest());
    const onReq = (e: Event) => apply((e as CustomEvent<{ source: string }>).detail);
    window.addEventListener(OVERLAY_SOURCE_EVENT, onReq);
    return () => window.removeEventListener(OVERLAY_SOURCE_EVENT, onReq);
  }, []);

  // Registry-target overlay ("reg:<defId>"): its own params editor.
  const regDef = regOverlayDef(type);
  const [regParams, setRegParams] = useState<Record<string, number>>({});

  const addOverlay = () => {
    if (!source) return;
    // Multi-line sources compute on the chosen line (default: the MAIN line —
    // ADX, not +DI). Single-line sources store none (first series).
    const chosenLine = sourceOutputs.length > 1 ? (line ?? primaryLineKey(sourceBase)) : primaryLineKey(sourceBase);
    const overlay: IndicatorOverlay = {
      id: `${source}-${type}-${period}-${Date.now()}`,
      source,
      ...(chosenLine ? { sourceLine: chosenLine } : {}),
      type,
      // Autocorr interprets `period` as the trailing window — nudge tiny
      // MA-style defaults up so window − lag has enough pairs to correlate.
      // Registry targets keep their params in `params`; `period` mirrors the
      // main window param for labels / ids only.
      period: regDef
        ? (() => { const rp = regOverlayParams(regDef, regParams); return rp.period ?? rp.window ?? rp[regDef.params[0]?.key ?? ""] ?? 0; })()
        : type === "autocorr" ? Math.max(period, acLag + 10) : period,
      ...(regDef ? { params: { ...regParams } } : {}),
      ...(type === "bollinger" || type === "meanband" ? { mult: bbMult } : {}),
      ...(type === "stochastic" ? { d: dSmooth } : {}),
      ...(type === "macd" ? { slow: macdSlow, signal: macdSignal } : {}),
      ...(type === "autocorr" ? { lag: acLag } : {}),
    };
    onChangeIndicators({ ...activeIndicators, indicatorOverlays: [...overlays, overlay] });
  };

  const removeOverlay = (id: string) => {
    onChangeIndicators({
      ...activeIndicators,
      // Overlays chained on this one go too (they'd have no source).
      indicatorOverlays: withoutOverlay(overlays, id),
    });
  };

  return (
    <div className="border-t border-border pt-3" ref={sectionRef} data-testid="indicator-overlays-section">
      <SectionHeader
        title="Indicator Overlays"
        collapsed={collapsed}
        onToggle={onToggle}
        className="mb-3"
      />
      {!collapsed && (
        <>
          {overlays.length > 0 && (
            <div className="flex flex-wrap gap-1 mb-2">
              {overlays.map((o) => (
                <span
                  key={o.id}
                  className="flex items-center gap-1 text-[9px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground"
                >
                  {regOverlayDef(o.type) ? (
                    <span data-testid={`ovl-chip-reg-${o.id}`}>{regOverlayDef(o.type)!.label}{o.period ? ` ${o.period}` : ""}</span>
                  ) : (<>
                  {o.type.toUpperCase()}({o.period}
                  {o.type === "macd" ? `,${o.slow ?? 26},${o.signal ?? 9}` : ""}
                  {o.type === "stochastic" ? `,${o.d ?? 3}` : ""}
                  {o.type === "autocorr" ? `,lag ${o.lag ?? 1}` : ""})
                  </>)}
                  {(o.type === "bollinger" || o.type === "meanband") && o.mult !== undefined ? ` ${o.mult}σ` : ""} on{" "}
                  {sourceLabel(o.source)}
                  {(() => {
                    const base = sourceBaseId(o.source, overlays);
                    const named = lineLabel(base, o.sourceLine);
                    const outs = indicatorOutputs(base);
                    // Named line on a multi-line source: editable in place.
                    if (named && outs.length > 1 && !o.sourceLine!.includes(":")) {
                      return (
                        <Select
                          value={o.sourceLine}
                          onValueChange={(v) =>
                            onChangeIndicators({
                              ...activeIndicators,
                              indicatorOverlays: overlays.map((x) => (x.id === o.id ? { ...x, sourceLine: v } : x)),
                            })
                          }
                        >
                          <Hinted id="shared-ind-ovl-line-edit" hint={indHint("shared-ind-ovl-line-edit", `Now: ${named}.`)}><SelectTrigger
                            className="h-4 px-1 py-0 gap-0.5 text-[9px] border-input w-auto min-w-0"
                            data-testid={`ovl-line-${o.id}`}
                          >
                            <span>· {named}</span>
                          </SelectTrigger></Hinted>
                          <SelectContent>
                            {outs.map((l) => (
                              <SelectItem key={l.key} value={l.key} className="text-[10px]">{l.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      );
                    }
                    if (named) return <span data-testid={`ovl-line-${o.id}`}> · {named}</span>;
                    // Legacy overlay (no sourceLine) on a source whose first
                    // line isn't its main one — say which line it really uses.
                    const mm = o.sourceLine ? null : legacyLineMismatch(base);
                    if (!mm) return null;
                    return (
                      <>
                        <span data-testid={`ovl-line-${o.id}`}> · {mm.legacy.label}</span>
                        <Hinted id="shared-ind-ovl-line-fix" hint={indHint("shared-ind-ovl-line-fix", `Switch to ${mm.primary.label}.`)}><button
                          type="button"
                          onClick={() =>
                            onChangeIndicators({
                              ...activeIndicators,
                              indicatorOverlays: overlays.map((x) => (x.id === o.id ? { ...x, sourceLine: mm.primary.key } : x)),
                            })
                          }
                          className="px-0.5 rounded border border-amber-500/60 text-amber-800 dark:text-amber-500 hover:bg-amber-500/10"
                          data-testid={`ovl-line-fix-${o.id}`}
                        >
                          use {mm.primary.label}
                        </button></Hinted>
                      </>
                    );
                  })()}
                  {PANE_OVERLAY_TYPES.has(o.type) && (
                    <Hinted id="shared-ind-ovl-lookback" hint={indHint("shared-ind-ovl-lookback", `${o.lookbackOff ? "Hidden" : "Shown"} now — window ${o.period} bars on ${sourceLabel(o.source)}.`)}><button
                      type="button"
                      onClick={() =>
                        onChangeIndicators({
                          ...activeIndicators,
                          indicatorOverlays: overlays.map((x) => {
                            if (x.id !== o.id) return x;
                            const { lookbackOff: _drop, ...rest } = x;
                            return o.lookbackOff ? rest : { ...rest, lookbackOff: true };
                          }),
                        })
                      }
                      className={`px-0.5 rounded border border-input ${o.lookbackOff ? "opacity-40 line-through" : ""}`}
                      data-testid={`ovl-lookback-${o.id}`}
                    >
                      W
                    </button></Hinted>
                  )}
                  <Hinted id="shared-ind-ovl-remove" hint={indHint("shared-ind-ovl-remove", `${o.type.toUpperCase()}(${o.period}) on ${sourceLabel(o.source)}.`)}><button
                    onClick={() => removeOverlay(o.id)}
                    className="hover:text-foreground"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button></Hinted>
                </span>
              ))}
            </div>
          )}
          {availableSources.length > 0 ? (
            <div className="space-y-1.5">
              <Select value={source} onValueChange={setSource}>
                <Hinted id="shared-ind-ovl-source" hint={indHint("shared-ind-ovl-source", `${availableSources.length} source pane(s) available${source ? `; selected: ${sourceLabel(source)}` : ""}.`)}><SelectTrigger className="h-6 text-[10px]" data-testid="overlay-source-select">
                  <SelectValue placeholder="Source" />
                </SelectTrigger></Hinted>
                <SelectContent>
                  {availableSources.map((s) => (
                    <SelectItem key={s} value={s} className="text-[10px]">
                      {sourceLabel(s)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {sourceOutputs.length > 1 && (
                <Select value={line ?? primaryLineKey(sourceBase)} onValueChange={setLine}>
                  <Hinted id="shared-ind-ovl-line" hint={indHint("shared-ind-ovl-line", `${sourceLabel(source)} draws ${sourceOutputs.length} lines: ${sourceOutputs.map((l) => l.label).join(", ")}.`)}><SelectTrigger className="h-6 text-[10px]" data-testid="overlay-line-select">
                    <SelectValue placeholder="Line" />
                  </SelectTrigger></Hinted>
                  <SelectContent>
                    {sourceOutputs.map((l) => (
                      <SelectItem key={l.key} value={l.key} className="text-[10px]">
                        Line: {l.label}{l.key === primaryLineKey(sourceBase) ? " (main)" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Select
                value={type}
                onValueChange={(t) => {
                  setType(t);
                  setRegParams({});
                  // Switching between short (RSI/MA) and long (Z/percentile)
                  // lookback families: snap to that family's default window.
                  if (!overlayPeriodPresets(t).includes(period)) setPeriod(t === "zscore" || t === "pctrank" ? 63 : 14);
                }}
              >
                <Hinted id="shared-ind-ovl-type" hint={indHint("shared-ind-ovl-type", `Selected: ${regDef ? `${regDef.label} (own pane)` : OVERLAY_TYPES.find((t) => t.value === type)?.label ?? type}.`)}><SelectTrigger className="h-6 text-[10px]" data-testid="overlay-type-select">
                  <SelectValue placeholder="Type" />
                </SelectTrigger></Hinted>
                <SelectContent>
                  {OVERLAY_TYPES.map((t) => (
                    <SelectItem key={t.value} value={t.value} className="text-[10px]">
                      {t.label}
                    </SelectItem>
                  ))}
                  <SelectSeparator />
                  <SelectGroup>
                    <SelectLabel className="text-[9px] uppercase tracking-wide text-muted-foreground">Any indicator (own pane)</SelectLabel>
                    {regOverlayTargets().map((d) => (
                      <SelectItem key={d.id} value={`${REG_OVERLAY_PREFIX}${d.id}`} className="text-[10px]">
                        {d.label}{regOverlayTag(d)}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              {regDef && (
                <div className="space-y-1" data-testid="overlay-reg-params">
                  {regDef.params.map((pr) => {
                    const cur = regParams[pr.key] ?? pr.default;
                    return (
                      <div key={pr.key} className="flex items-center gap-1">
                        <span className="text-[9px] text-muted-foreground flex-1 truncate">{pr.label}</span>
                        {pr.options ? (
                          <Hinted id="shared-ind-ovl-reg-param" hint={indHint("shared-ind-ovl-reg-param", `${pr.label}: ${pr.options.find((o) => o.value === cur)?.label ?? cur}.`)}><select
                            value={cur}
                            onChange={(e) => setRegParams((prev) => ({ ...prev, [pr.key]: Number(e.target.value) }))}
                            className="h-5 text-[9px] bg-background border border-input rounded px-1"
                            data-testid={`overlay-reg-param-${pr.key}`}
                          >
                            {pr.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                          </select></Hinted>
                        ) : (
                          <Hinted id="shared-ind-ovl-reg-param" hint={indHint("shared-ind-ovl-reg-param", `${pr.label}: ${cur} (default ${pr.default}).`)}><Input
                            type="number"
                            min={pr.min}
                            max={pr.max}
                            step={pr.step ?? 1}
                            value={cur}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (Number.isFinite(v) && v >= pr.min && v <= pr.max) setRegParams((prev) => ({ ...prev, [pr.key]: v }));
                            }}
                            className="h-5 w-14 text-[9px] px-1"
                            data-testid={`overlay-reg-param-${pr.key}`}
                          /></Hinted>
                        )}
                      </div>
                    );
                  })}
                  {!regDef.worksOnCloseOnly && (
                    <div className="text-[9px] text-amber-700 dark:text-amber-500/90">
                      Uses high/low data — on an indicator line it gets high = low = close, so it reads as a close-only variant.
                    </div>
                  )}
                </div>
              )}
              <div className={`flex items-center gap-1 ${regDef ? "hidden" : ""}`}>
                {overlayPeriodPresets(type).map((p) => (
                  <Hinted key={p} id="shared-ind-ovl-period" hint={indHint("shared-ind-ovl-period", `${p} bars${period === p ? " (current)" : ""}.`)}><Button
                    size="sm"
                    variant={period === p ? "default" : "secondary"}
                    className="h-5 px-1.5 text-[9px] flex-1"
                    onClick={() => setPeriod(p)}
                  >
                    {p}
                  </Button></Hinted>
                ))}
                <Hinted id="shared-ind-ovl-period-input" hint={indHint("shared-ind-ovl-period-input", `Current: ${period} bars.`)}><Input
                  type="number"
                  min={2}
                  value={period}
                  onChange={(e) => {
                    const v = parseInt(e.target.value, 10);
                    if (v > 1) setPeriod(v);
                  }}
                  className="h-5 w-12 text-[9px] px-1"
                  data-testid="overlay-custom-period"
                /></Hinted>
              </div>
              {(type === "bollinger" || type === "meanband") && (
                <div className="flex items-center gap-1">
                  {[1, 1.5, 2, 2.5].map((g) => (
                    <Hinted key={g} id="shared-ind-ovl-mult" hint={indHint("shared-ind-ovl-mult", `${g}σ${bbMult === g ? " (current)" : ""}.`)}><Button
                      size="sm"
                      variant={bbMult === g ? "default" : "secondary"}
                      className="h-5 px-1.5 text-[9px] flex-1"
                      onClick={() => setBbMult(g)}
                    >
                      {g}σ
                    </Button></Hinted>
                  ))}
                </div>
              )}
              {type === "autocorr" && (
                <div className="flex items-center gap-1">
                  <span className="text-[9px] text-muted-foreground">Lag</span>
                  {[1, 2, 5, 10].map((l) => (
                    <Hinted key={l} id="shared-ind-ovl-lag" hint={indHint("shared-ind-ovl-lag", `Lag ${l}${acLag === l ? " (current)" : ""}.`)}><Button
                      size="sm"
                      variant={acLag === l ? "default" : "secondary"}
                      className="h-5 px-1.5 text-[9px] flex-1"
                      onClick={() => setAcLag(l)}
                    >
                      {l}
                    </Button></Hinted>
                  ))}
                  <Hinted id="shared-ind-ovl-lag-input" hint={indHint("shared-ind-ovl-lag-input", `Current lag: ${acLag}.`)}><Input
                    type="number"
                    min={1}
                    value={acLag}
                    onChange={(e) => { const v = parseInt(e.target.value, 10); if (v >= 1) setAcLag(v); }}
                    className="h-5 w-12 text-[9px] px-1"
                    data-testid="overlay-ac-lag"
                  /></Hinted>
                </div>
              )}
              {type === "autocorr" && (
                <div className="text-[9px] text-muted-foreground">
                  Period above = trailing window (63 ≈ 3mo of daily bars).
                </div>
              )}
              {type === "stochastic" && (
                <div className="flex items-center gap-1">
                  <span className="text-[9px] text-muted-foreground">%D smooth</span>
                  <Hinted id="shared-ind-ovl-stoch-d" hint={indHint("shared-ind-ovl-stoch-d", `Current: ${dSmooth}.`)}><Input
                    type="number"
                    min={1}
                    value={dSmooth}
                    onChange={(e) => { const v = parseInt(e.target.value, 10); if (v >= 1) setDSmooth(v); }}
                    className="h-5 w-12 text-[9px] px-1"
                    data-testid="overlay-stoch-d"
                  /></Hinted>
                </div>
              )}
              {type === "macd" && (
                <div className="flex items-center gap-1">
                  <span className="text-[9px] text-muted-foreground">Slow</span>
                  <Hinted id="shared-ind-ovl-macd-slow" hint={indHint("shared-ind-ovl-macd-slow", `Current: fast ${period}, slow ${macdSlow}.`)}><Input
                    type="number"
                    min={2}
                    value={macdSlow}
                    onChange={(e) => { const v = parseInt(e.target.value, 10); if (v > 1) setMacdSlow(v); }}
                    className="h-5 w-12 text-[9px] px-1"
                    data-testid="overlay-macd-slow"
                  /></Hinted>
                  <span className="text-[9px] text-muted-foreground">Signal</span>
                  <Hinted id="shared-ind-ovl-macd-signal" hint={indHint("shared-ind-ovl-macd-signal", `Current: ${macdSignal}.`)}><Input
                    type="number"
                    min={1}
                    value={macdSignal}
                    onChange={(e) => { const v = parseInt(e.target.value, 10); if (v >= 1) setMacdSignal(v); }}
                    className="h-5 w-12 text-[9px] px-1"
                    data-testid="overlay-macd-signal"
                  /></Hinted>
                </div>
              )}
              <Hinted id="shared-ind-ovl-add" hint={indHint("shared-ind-ovl-add", `${overlays.length} overlay(s) on this pane now.`)}><Button
                variant="outline"
                className="h-6 w-full text-[10px] gap-1"
                onClick={addOverlay}
                data-testid="add-overlay-btn"
              >
                <Plus className="w-3 h-3" />
                Add {type.toUpperCase()}({period}) on {source ? sourceLabel(source) : "..."}
              </Button></Hinted>
            </div>
          ) : (
            <p className="text-[10px] text-muted-foreground dark:text-muted-foreground/85 italic">
              Enable a sub-chart indicator (RSI, MACD, ATR, etc.) first, then add overlays here.
            </p>
          )}
        </>
      )}
    </div>
  );
}

// ── Compact colour swatch + picker ──
/** Compact click-to-cycle line-thickness control (1→2→3→4→1). The preview bar
 *  renders at the current thickness in the indicator's own colour, so it shows
 *  both the width and the colour at a glance. Drives the same store as the
 *  colour swatch, so changes persist with the workspace. */
function WidthCycle({ colorKey, label }: { colorKey: IndicatorColorKey; label: string }) {
  const { widths, setWidth, colors } = useIndicatorColors();
  const w = widths[colorKey] ?? 1;
  return (
    <Hinted id="shared-ind-width" hint={indHint("shared-ind-width", `${label}: ${w} px now.`)}><button
      type="button"
      onClick={() => setWidth(colorKey, w >= 4 ? 1 : w + 1)}
      data-testid={`width-cycle-${colorKey}`}
      className="relative flex items-center justify-center w-5 h-4 rounded border border-border/50 hover:border-foreground/60 transition-colors shrink-0"
    >
      <span className="block w-3 rounded-full" style={{ height: `${w}px`, backgroundColor: colors[colorKey] }} />
    </button></Hinted>
  );
}

// SVG dash pattern per style, mirroring lightweight-charts' rendering (dotted
// styles use round caps so a zero-length dash draws a dot).
const STYLE_PREVIEW: Record<MaLineStyle, { dash?: string; cap: "butt" | "round" }> = {
  solid: { cap: "butt" },
  dashed: { dash: "4 3", cap: "butt" },
  dotted: { dash: "0.1 3", cap: "round" },
  largeDashed: { dash: "8 4", cap: "butt" },
  sparseDotted: { dash: "0.1 6", cap: "round" },
};

/** Compact click-to-cycle line-style control (solid → dashed → dotted → large
 *  dashed → sparse dotted). The preview renders a short rule in the current
 *  style + the indicator's colour. Drives the same store as the colour/width
 *  controls, so changes persist with the workspace. */
function StyleCycle({ colorKey, label }: { colorKey: IndicatorColorKey; label: string }) {
  const { styles, setStyle, colors } = useIndicatorColors();
  const cur: MaLineStyle = styles[colorKey] ?? "solid";
  const next = () => {
    const i = MA_LINE_STYLES.indexOf(cur);
    setStyle(colorKey, MA_LINE_STYLES[(i + 1) % MA_LINE_STYLES.length]);
  };
  const pv = STYLE_PREVIEW[cur];
  return (
    <Hinted id="shared-ind-style" hint={indHint("shared-ind-style", `${label}: ${MA_LINE_STYLE_LABELS[cur]} now.`)}><button
      type="button"
      onClick={next}
      data-testid={`style-cycle-${colorKey}`}
      className="relative flex items-center justify-center w-5 h-4 rounded border border-border/50 hover:border-foreground/60 transition-colors shrink-0"
    >
      <svg width="14" height="4" viewBox="0 0 14 4" aria-hidden="true">
        <line
          x1="0.5"
          y1="2"
          x2="13.5"
          y2="2"
          stroke={colors[colorKey]}
          strokeWidth="2"
          strokeLinecap={pv.cap}
          strokeDasharray={pv.dash}
        />
      </svg>
    </button></Hinted>
  );
}

/** Convert a hex colour + alpha (0–1) to an rgba() string (for the preview). */
function rgbaFromHex(color: string, a: number): string {
  if (!color.startsWith("#")) return color;
  let h = color.slice(1);
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/** Compact click-to-cycle line-opacity control (100 → 75 → 50 → 25%). The preview
 *  shows the indicator's colour at the current alpha over a checkerboard, so the
 *  transparency is literally visible. Drives the same store as the other line
 *  controls, so changes persist with the workspace. */
function OpacityCycle({ colorKey, label }: { colorKey: IndicatorColorKey; label: string }) {
  const { opacities, setOpacity, colors } = useIndicatorColors();
  const o = opacities[colorKey] ?? 1;
  const next = () => {
    const i = MA_OPACITY_STEPS.findIndex((s) => Math.abs(s - o) < 0.01);
    setOpacity(colorKey, MA_OPACITY_STEPS[i < 0 ? 0 : (i + 1) % MA_OPACITY_STEPS.length]);
  };
  return (
    <Hinted id="shared-ind-opacity" hint={indHint("shared-ind-opacity", `${label}: ${Math.round(o * 100)} % now.`)}><button
      type="button"
      onClick={next}
      data-testid={`opacity-cycle-${colorKey}`}
      className="relative flex items-center justify-center w-5 h-4 rounded border border-border/50 hover:border-foreground/60 transition-colors shrink-0"
    >
      <span
        className="relative block w-3 h-3 rounded-sm overflow-hidden"
        style={{ background: "repeating-conic-gradient(#94a3b8 0% 25%, #475569 0% 50%) 50% / 6px 6px" }}
      >
        <span className="absolute inset-0" style={{ backgroundColor: rgbaFromHex(colors[colorKey], o) }} />
      </span>
    </button></Hinted>
  );
}

/** Compact toggle for value-gradient mode. The preview is a bar fading vertically
 *  from a faint (low) to a full (high) version of the indicator's colour, matching
 *  the drawn by-value gradient. Highlighted when on. Drives the same store as the
 *  other line controls. */
function GradientToggle({ colorKey, label }: { colorKey: IndicatorColorKey; label: string }) {
  const { gradients, setGradient, colors } = useIndicatorColors();
  const on = !!gradients[colorKey];
  const c = colors[colorKey];
  return (
    <Hinted id="shared-ind-gradient" hint={indHint("shared-ind-gradient", `${label}: gradient ${on ? "on" : "off"} now.`)}><button
      type="button"
      onClick={() => setGradient(colorKey, !on)}
      data-testid={`gradient-toggle-${colorKey}`}
      aria-pressed={on}
      className={`relative flex items-center justify-center w-5 h-4 rounded border transition-colors shrink-0 ${on ? "border-foreground/70 ring-1 ring-foreground/30" : "border-border/50 hover:border-foreground/60"}`}
    >
      <span
        className="block w-3 h-3 rounded-sm"
        style={{ backgroundImage: `linear-gradient(to top, ${rgbaFromHex(c, 0.12)}, ${c})` }}
      />
    </button></Hinted>
  );
}

function ColorSwatch({ colorKey, label, compact = false }: { colorKey: IndicatorColorKey; label: string; compact?: boolean }) {
  const { colors, setColor, resetColor, overrides } = useIndicatorColors();
  const current = colors[colorKey];
  const isOverridden = colorKey in overrides;

  const swatch = (
    <Hinted id="shared-ind-color" hint={indHint("shared-ind-color", `${label}: ${current}${isOverridden ? " (overridden)" : " (default)"}.`)}><label className="relative cursor-pointer shrink-0">
      <span
        className={`block ${compact ? "w-3 h-3" : "w-4 h-4"} rounded border border-border/50`}
        style={{ backgroundColor: current }}
      />
      <input
        type="color"
        value={current.startsWith("rgba") || current.startsWith("#") ? (current.startsWith("#") ? current.slice(0, 7) : "#888888") : current}
        onChange={(e) => setColor(colorKey, e.target.value)}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        data-testid={`color-input-${colorKey}`}
      />
    </label></Hinted>
  );

  // Compact: just the dot (+ a reset affordance on hover if overridden), for use
  // inline next to a control that already renders the label.
  if (compact) {
    return (
      <span className="flex items-center gap-1 group">
        {swatch}
        {isOverridden && (
          <Hinted id="shared-ind-color-reset" hint={indHint("shared-ind-color-reset", `${label}.`)}><button
            onClick={() => resetColor(colorKey)}
            className="opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-foreground"
            data-testid={`color-reset-${colorKey}`}
          >
            <RotateCcw className="w-2.5 h-2.5" />
          </button></Hinted>
        )}
      </span>
    );
  }

  return (
    <div className="flex items-center gap-1.5 group">
      {swatch}
      <span className="text-[9px] text-muted-foreground flex-1 leading-tight break-words" title={label}>{label}</span>
      {isOverridden && (
        <Hinted id="shared-ind-color-reset" hint={indHint("shared-ind-color-reset", `${label}.`)}><button
          onClick={() => resetColor(colorKey)}
          className="opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-foreground"
          data-testid={`color-reset-${colorKey}`}
        >
          <RotateCcw className="w-2.5 h-2.5" />
        </button></Hinted>
      )}
    </div>
  );
}

export function IndicatorColorEditor() {
  const [open, setOpen] = useState(false);
  const { resetAll, overrides, widthOverrides, styleOverrides, opacityOverrides, gradientOverrides } = useIndicatorColors();
  const hasOverrides =
    Object.keys(overrides).length > 0 ||
    Object.keys(widthOverrides).length > 0 ||
    Object.keys(styleOverrides).length > 0 ||
    Object.keys(opacityOverrides).length > 0 ||
    Object.keys(gradientOverrides).length > 0;

  return (
    <div className="border-t border-border pt-3">
      <div className="flex items-center justify-between mb-2">
        <Hinted id="shared-ind-colors-open" hint={indHint("shared-ind-colors-open", `${open ? "Open" : "Closed"} now${hasOverrides ? "; some overrides are set" : "; all defaults"}.`)}><button
          className="flex items-center gap-1.5 text-[10px] text-muted-foreground font-semibold uppercase tracking-wider hover:text-foreground transition-colors"
          onClick={() => setOpen((o) => !o)}
        >
          <Palette className="w-3 h-3" /> Colors
        </button></Hinted>
        <div className="flex items-center gap-1">
          {hasOverrides && (
            <Hinted id="shared-ind-colors-reset-all"><button
              onClick={resetAll}
              className="text-[9px] text-muted-foreground hover:text-foreground flex items-center gap-0.5 transition-colors"
            >
              <RotateCcw className="w-2.5 h-2.5" /> Reset
            </button></Hinted>
          )}
        </div>
      </div>
      {open && (
        <div className="space-y-3">
          {/* Moving Averages */}
          <div className="space-y-1">
            <p className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 font-medium">Moving Averages</p>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              <ColorSwatch colorKey="sma" label="SMA" />
              <ColorSwatch colorKey="ema" label="EMA" />
              <ColorSwatch colorKey="hma" label="HMA" />
              <ColorSwatch colorKey="wma" label="WMA" />
              <ColorSwatch colorKey="dema" label="DEMA" />
              <ColorSwatch colorKey="tema" label="TEMA" />
              <ColorSwatch colorKey="kama" label="KAMA" />
              <ColorSwatch colorKey="frama" label="FRAMA" />
              <ColorSwatch colorKey="t3" label="T3" />
              <ColorSwatch colorKey="alma" label="ALMA" />
              <ColorSwatch colorKey="lsma" label="LSMA" />
              <ColorSwatch colorKey="slsma" label="SLSMA" />
              <ColorSwatch colorKey="vwap" label="VWAP" />
            </div>
          </div>

          {/* Bollinger */}
          <div className="space-y-1">
            <p className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 font-medium">Bollinger Bands</p>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              <ColorSwatch colorKey="bollinger_basis" label="Basis" />
              <ColorSwatch colorKey="bollinger_band" label="Bands" />
            </div>
          </div>

          {/* RSI */}
          <div className="space-y-1">
            <p className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 font-medium">RSI</p>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              <ColorSwatch colorKey="rsi_line" label="Line" />
            </div>
          </div>

          {/* MACD */}
          <div className="space-y-1">
            <p className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 font-medium">MACD</p>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              <ColorSwatch colorKey="macd_line" label="MACD" />
              <ColorSwatch colorKey="macd_signal" label="Signal" />
              <ColorSwatch colorKey="macd_histogram_pos" label="Hist +" />
              <ColorSwatch colorKey="macd_histogram_neg" label="Hist −" />
            </div>
          </div>

          {/* Stochastic */}
          <div className="space-y-1">
            <p className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 font-medium">Stochastic</p>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              <ColorSwatch colorKey="stoch_k" label="%K" />
              <ColorSwatch colorKey="stoch_d" label="%D" />
            </div>
          </div>

          {/* Other */}
          <div className="space-y-1">
            <p className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 font-medium">Other</p>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              <ColorSwatch colorKey="atr" label="ATR" />
              <ColorSwatch colorKey="roc" label="ROC" />
              <ColorSwatch colorKey="obv" label="OBV" />
              <ColorSwatch colorKey="mean" label="Mean" />
            </div>
          </div>

          {/* Heikin-Ashi */}
          <div className="space-y-1">
            <p className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 font-medium">Heikin-Ashi</p>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              <ColorSwatch colorKey="ha_up" label="Up" />
              <ColorSwatch colorKey="ha_down" label="Down" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
