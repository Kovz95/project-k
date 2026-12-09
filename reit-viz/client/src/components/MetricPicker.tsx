// The one metric picker for every metric dropdown in the app
// (docs/metric-picker-rollout-plan.md). Popover trigger → panel with the
// All | Market | Fundamentals (| Other) family scope, a search box and the
// category-grouped list the Charts Pick Series list introduced (2d45735):
// Price / Valuation / Yields / Estimates … then the parsed-fundamental
// "TICKER › Category › Sub" groups.
//
//   mode="single"  value / onChange(m)            closes on pick
//   mode="multi"   selected / onChangeMany(ms)    checkbox rows, stays open
//   mode="add"     onAdd(m) (+ exclude)           closes on pick
//
// List: `groups` (pre-grouped) or `metrics` (flat → groupMetricsByCategory) or
// nothing (the app-wide universe, lib/metricUniverse). `include` narrows by
// category (page subsets: Estimates only, Valuation + Yields…); `frontGroups`
// are pinned ahead of the tabs' scoping (e.g. "Attribution (computed)");
// `symbols` applies per-name coverage (lib/useMetricCoverage). Search is ours
// (cmdk's filter is off) so the tab counts reflect the query exactly like the
// sidebar: a Market-scoped query that only hits fundamentals shows the
// "no market metrics match — show all" hint.
//
// Test ids: trigger = `testId`; panel `${testId}-panel`; search
// `${testId}-search`; tabs `${testId}-family-${key}`; category headers
// `${testId}-cat-${category}`; rows `${testId}-opt-${metric}`.
import { isPrintSeriesMetric } from "@shared/derivedMetrics";
import { useCallback, useMemo, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Command, CommandInput, CommandList, CommandItem } from "@/components/ui/command";
import { Checkbox } from "@/components/ui/checkbox";
import { Check, ChevronDown, ChevronsUpDown } from "lucide-react";
import { groupMetricsByCategory, isMetricUnavailable } from "@/lib/metricCategories";
import { useMetricCatalogVersion, useShowTransforms } from "@/lib/metricCatalog";
import { useMetricUniverse } from "@/lib/metricUniverse";
import { useMetricCoverage, filterGroupsByCoverage } from "@/lib/useMetricCoverage";
import {
  useMetricFamilyScope, countFamilies, scopeGroups, visibleFamilyTabs, searchGroups, familyLabel,
  type MetricGroup, type FamilyScope,
} from "@/lib/useMetricFamilyScope";
import MetricFamilyTabs from "@/components/MetricFamilyTabs";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { SHARED_PICKER_HINTS } from "@/lib/hints/sharedPickers";
import "@/lib/hints/sharedPickers"; // registers the shared picker hints wherever this mounts
import { cn } from "@/lib/utils";
import { EvHeldMark } from "@/components/ValuationAsOf";

export type MetricPickerMode = "single" | "multi" | "add";

/** `include` helper: keep only metrics in these categories (CATEGORY_ORDER names). */
export const inCategories = (...cats: string[]) => { const s = new Set(cats); return (_m: string, c: string) => s.has(c); };
/** Multiples + yields (the "valuation" subset several pages offer). */
export const VALUATION_CATEGORIES = ["Valuation", "Valuation (Bloomberg adj. EPS / EV)", "Yields"];

export interface MetricPickerListProps {
  /** Pre-grouped list (wins over `metrics`). */
  groups?: readonly MetricGroup[];
  /** Flat list, grouped here. Omit both to offer the app-wide universe. */
  metrics?: readonly string[];
  /** Extra names unioned into the universe when neither `groups` nor `metrics` is given. */
  extraMetrics?: readonly string[];
  /** Groups pinned above the scoped list (always visible, still searched). */
  frontGroups?: readonly MetricGroup[];
  /** Narrow by category / metric (page subsets). */
  include?: (metric: string, category: string) => boolean;
  /** Engines that need a DENSE daily series (MA optimizers, correlation on levels, PCA) hide the print series
   *  (parsed fundamentals, reported ratios, guidance). "transforms" keeps their YoY / QoQ forms, which make sense
   *  at print dates (a Correlation driver scan on `Reported · … YoY %`). */
  dense?: boolean | "transforms";
  /** Offer only metrics these names have current data for (pairs "A/B" ok). */
  symbols?: readonly (string | null | undefined)[];
  coverageMode?: "all" | "any";
  /** Display label (defaults to the metric name). */
  labelOf?: (metric: string) => string;
  /** Custom row body (after the check / checkbox). */
  renderItem?: (metric: string) => ReactNode;
  /** Show the family tabs (default true; off for tiny curated lists). */
  families?: boolean;
  /** Categories to list first (valuation-centric pages: Default, Valuation, Yields). */
  frontCategories?: readonly string[];
  /** A "none" row at the top; picking it calls onChange(""). */
  allowEmpty?: string | false;
  /** Pin a "Price" row (value "close") at the top, labelled "Price" — the default of the
   *  analyses that run on any metric (docs/metric-expansion-plan.md §1.6). Opt-in, so
   *  existing pickers are unchanged. */
  includePrice?: boolean;
}

export interface MetricPickerProps extends MetricPickerListProps {
  mode?: MetricPickerMode;
  value?: string | null;
  onChange?: (metric: string) => void;
  selected?: readonly string[];
  onChangeMany?: (metrics: string[]) => void;
  onAdd?: (metric: string) => void;
  /** add mode: metrics already in the host's list (hidden). */
  exclude?: readonly string[];
  testId: string;
  placeholder?: string;
  disabled?: boolean;
  triggerClassName?: string;
  triggerStyle?: CSSProperties;
  /** Tailwind width class for the panel (default w-[380px]). */
  panelClassName?: string;
  align?: "start" | "center" | "end";
  side?: "top" | "bottom" | "left" | "right";
  /** Trigger text override (multi mode summarises by default). */
  triggerLabel?: ReactNode;
  title?: string;
  /** Custom trigger element (icon buttons). It must carry its own data-testid
   *  (= `testId`) — the panel's inner ids still derive from `testId`. */
  renderTrigger?: (state: { open: boolean }) => ReactElement;
}

/** The pinned group `includePrice` adds; its row's testid is `${testId}-opt-close`. */
export const PRICE_FRONT_GROUP: MetricGroup = { category: "Price", metrics: ["close"] };
/** `includePrice` → a pinned Price group + "close" labelled "Price" (applied once). */
const PRICE_ONLY_FRONT: readonly MetricGroup[] = [PRICE_FRONT_GROUP];
const priceLabel = (m: string) => (m === "close" ? "Price" : m);
function withPriceOption<P extends MetricPickerListProps>(p: P): P {
  if (!p.includePrice) return p;
  const labelOf = p.labelOf;
  return {
    ...p,
    includePrice: false,
    // Module constants when the host passes none, so the model's memos stay stable.
    frontGroups: p.frontGroups?.length ? [PRICE_FRONT_GROUP, ...p.frontGroups] : PRICE_ONLY_FRONT,
    labelOf: labelOf ? (m: string) => (m === "close" ? "Price" : labelOf(m)) : priceLabel,
  };
}

const COLLAPSED_LS_KEY = "reit-viz.metricPicker.collapsedCats.v1";
function readCollapsed(): Set<string> {
  try {
    const raw = localStorage.getItem(COLLAPSED_LS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) return new Set(parsed.filter((s) => typeof s === "string"));
  } catch {}
  return new Set();
}
function writeCollapsed(s: Set<string>) {
  try { localStorage.setItem(COLLAPSED_LS_KEY, JSON.stringify([...s])); } catch {}
}

/** Builds the scoped + searched groups and the tab state. Shared by the
 *  popover and the inline panel. */
function useMetricPickerModel(p: MetricPickerListProps & { keep?: string | null; exclude?: readonly string[]; query: string }) {
  const universe = useMetricUniverse(p.extraMetrics);
  const catalogVersion = useMetricCatalogVersion();
  const showTransforms = useShowTransforms();
  const flat = p.groups ? null : (p.metrics ?? universe);
  const flatKey = flat ? flat.join("\u0001") : "";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const baseGroups = useMemo<MetricGroup[]>(() => (p.groups ? [...p.groups] : groupMetricsByCategory([...(flat ?? [])])), [p.groups, flatKey, catalogVersion, showTransforms]);
  const dense = p.dense;
  const include = useMemo(() => {
    if (!dense) return p.include;
    const keep = (m: string) => !isPrintSeriesMetric(m) || (dense === "transforms" && /\b(YoY|QoQ|2Y)\b/.test(m));
    return (m: string, c: string) => keep(m) && (!p.include || p.include(m, c));
  }, [dense, p.include]);
  const exclude = p.exclude;
  // Front-group metrics are pinned above the list, so they leave the
  // category groups (no duplicate rows / test ids).
  const frontKey = p.frontGroups ? p.frontGroups.flatMap((g) => g.metrics).join("\u0001") : "";
  const narrowed = useMemo(() => {
    if (!include && !(exclude && exclude.length) && !frontKey) return baseGroups;
    const ex = new Set([...(exclude ?? []), ...frontKey.split("\u0001").filter(Boolean)]);
    return baseGroups
      .map((g) => ({ ...g, metrics: g.metrics.filter((m) => (!include || include(m, g.category)) && !ex.has(m)) }))
      .filter((g) => g.metrics.length > 0);
  }, [baseGroups, include, exclude, frontKey]);
  const allNames = useMemo(() => narrowed.flatMap((g) => g.metrics), [narrowed]);
  const cov = useMetricCoverage([...(p.symbols ?? [])], allNames, p.coverageMode ?? "all");
  const coveredRaw = useMemo(() => (p.symbols && p.symbols.some(Boolean) ? filterGroupsByCoverage(narrowed, cov, p.keep) : narrowed), [narrowed, cov, p.symbols, p.keep]);
  const frontCatKey = p.frontCategories ? p.frontCategories.join("\u0001") : "";
  const covered = useMemo(() => {
    if (!frontCatKey) return coveredRaw;
    const order = frontCatKey.split("\u0001");
    const idx = (c: string) => { const i = order.indexOf(c); return i < 0 ? order.length : i; };
    return [...coveredRaw].sort((a, b) => idx(a.category) - idx(b.category));
  }, [coveredRaw, frontCatKey]);

  const [scope, setScope] = useMetricFamilyScope();
  const familiesOn = p.families !== false;
  const effectiveScope: FamilyScope = familiesOn ? scope : "all";
  const totals = useMemo(() => countFamilies(covered), [covered]);
  const tabs = useMemo(() => visibleFamilyTabs(totals, effectiveScope), [totals, effectiveScope]);
  const searched = useMemo(() => searchGroups(covered, p.query, p.labelOf), [covered, p.query, p.labelOf]);
  const counts = useMemo(() => countFamilies(searched), [searched]);
  const scoped = useMemo(() => scopeGroups(searched, effectiveScope), [searched, effectiveScope]);
  // Pinned groups obey the same availability rule as the list (a curated
  // multiple no loaded name backs is hidden), except the current value.
  const front = useMemo(() => {
    if (!p.frontGroups) return [];
    const avail = p.frontGroups
      .map((g) => ({ ...g, metrics: g.metrics.filter((m) => m === p.keep || !isMetricUnavailable(m)) }))
      .filter((g) => g.metrics.length > 0);
    return searchGroups(avail, p.query, p.labelOf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.frontGroups, p.query, p.labelOf, p.keep, catalogVersion]);
  // Current value no longer offered (coverage, data mode, stale list): keep
  // it reachable so the control never shows a value it cannot re-select.
  const keepMissing = useMemo(() => {
    const k = p.keep;
    if (!k) return false;
    if (front.some((g) => g.metrics.includes(k))) return false;
    return !covered.some((g) => g.metrics.includes(k));
  }, [p.keep, covered, front]);
  const showTabs = familiesOn && (tabs.length > 1 || effectiveScope !== "all");
  const empty = effectiveScope !== "all" && counts[effectiveScope] === 0;
  return { scope: effectiveScope, setScope, tabs, counts, scoped, front, showTabs, empty, keepMissing, total: counts.all + front.reduce((n, g) => n + g.metrics.length, 0) };
}

/** Popover width for every metric picker: landscape (the list's height stays
 *  ~380px), capped to the window. Inline hosts of MetricPickerPanel use it too. */
export const METRIC_PANEL_WIDTH = "w-[min(780px,calc(100vw-2rem))]";

/** The panel body (tabs + search + list) without a popover — for inline
 *  hosts (floating menus, side panels). */
export function MetricPickerPanel(props0: MetricPickerProps & { onClose?: () => void; autoFocus?: boolean }) {
  const props = withPriceOption(props0);
  const {
    mode = "single", value, onChange, selected = [], onChangeMany, onAdd, exclude,
    testId, labelOf, renderItem, allowEmpty, onClose,
  } = props;
  const [query, setQuery] = useState("");
  const keep = mode === "single" ? value ?? null : null;
  const model = useMetricPickerModel({ ...props, keep, exclude: mode === "add" ? exclude : undefined, query });
  const [collapsed, setCollapsed] = useState<Set<string>>(readCollapsed);
  const toggleCat = useCallback((c: string) => {
    setCollapsed((prev) => { const n = new Set(prev); if (n.has(c)) n.delete(c); else n.add(c); writeCollapsed(n); return n; });
  }, []);
  const selSet = useMemo(() => new Set(selected), [selected]);
  const label = useCallback((m: string) => (labelOf ? labelOf(m) : m), [labelOf]);

  const pick = useCallback((m: string) => {
    if (mode === "multi") {
      const next = selSet.has(m) ? selected.filter((x) => x !== m) : [...selected, m];
      onChangeMany?.(next);
      return;
    }
    if (mode === "add") onAdd?.(m); else onChange?.(m);
    onClose?.();
  }, [mode, selSet, selected, onChangeMany, onAdd, onChange, onClose]);

  const searching = query.trim().length > 0;
  const row = (m: string, extraCls = "") => {
    const isSel = mode === "multi" ? selSet.has(m) : mode === "single" && value === m;
    return (
      <CommandItem
        key={m}
        value={m}
        onSelect={() => pick(m)}
        className={cn("text-xs py-1 cursor-pointer", isSel && mode !== "multi" && "text-primary", extraCls)}
        data-testid={`${testId}-opt-${m}`}
        data-selected-metric={isSel ? "1" : undefined}
        title={label(m) === m ? m : `${label(m)} — ${m}`}
      >
        {mode === "multi" ? (
          <Checkbox checked={isSel} className="h-3.5 w-3.5 pointer-events-none" tabIndex={-1} />
        ) : isSel ? (
          <Check className="w-3 h-3 flex-shrink-0" />
        ) : (
          <span className="w-3 flex-shrink-0" />
        )}
        {renderItem ? renderItem(m) : <span className="min-w-0 [overflow-wrap:anywhere]">{label(m)}</span>}
        <EvHeldMark metric={m} className="flex-shrink-0" />
      </CommandItem>
    );
  };
  const group = (g: MetricGroup, pinned: boolean) => {
    const isCollapsed = !searching && collapsed.has(g.category);
    return (
      <div key={(pinned ? "front:" : "") + g.category} data-testid={`${testId}-group`}>
        <Hinted id="shared-metric-category" side="right">
        <button
          type="button"
          className="flex items-center gap-1 w-full text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground px-2 py-1 hover:bg-accent hover:text-foreground sticky top-0 bg-popover z-[1]"
          onClick={() => toggleCat(g.category)}
          data-testid={`${testId}-cat-${g.category}`}
          data-collapsed={isCollapsed ? "1" : undefined}
        >
          <ChevronDown className={`w-3 h-3 flex-shrink-0 transition-transform ${isCollapsed ? "-rotate-90" : ""}`} />
          <span className="min-w-0 [overflow-wrap:anywhere]">{g.category}</span>
          <span className="ml-auto font-mono text-[9px] opacity-60">{g.metrics.length}</span>
        </button>
        </Hinted>
        {/* Landscape layout: metrics flow into as many ~210px columns as the panel
            fits (3 in the default popover, 1 in a narrow inline host). */}
        {!isCollapsed && (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-1">
            {g.metrics.map((m) => row(m))}
          </div>
        )}
      </div>
    );
  };

  return (
    <Command shouldFilter={false} loop className="bg-transparent" data-testid={`${testId}-panel`}>
      {/* Hint on a block wrapper around the cmdk input (not on cmdk's internals); the
          span is forced to display:flex + full width so the input keeps its layout. */}
      <Hinted id="shared-metric-search" span className="flex flex-col w-full" side="top">
      <CommandInput
        placeholder="Search metrics…"
        value={query}
        onValueChange={setQuery}
        className="h-8 text-xs"
        autoFocus={props.autoFocus}
        data-testid={`${testId}-search`}
      />
      </Hinted>
      {model.showTabs && (
        <div className="px-1.5 pt-1.5 flex items-center gap-1">
          <MetricFamilyTabs scope={model.scope} onChange={model.setScope} counts={model.counts} tabs={model.tabs} testIdPrefix={`${testId}-family`} className="flex-1 min-w-0" />
          <HintExplainer id="shared-metric-families" side="left" />
        </div>
      )}
      <CommandList className="max-h-[380px]">
        {allowEmpty !== undefined && allowEmpty !== false && (
          <CommandItem value="__none__" onSelect={() => { onChange?.(""); onClose?.(); }} className="text-xs py-1 cursor-pointer italic text-muted-foreground" data-testid={`${testId}-opt-`}>
            {mode === "single" && !value ? <Check className="w-3 h-3 flex-shrink-0" /> : <span className="w-3 flex-shrink-0" />}
            <span>{allowEmpty}</span>
          </CommandItem>
        )}
        {model.keepMissing && keep && (
          <div data-testid={`${testId}-group`}>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground px-2 py-1">Current</div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-1">{row(keep, "opacity-70")}</div>
          </div>
        )}
        {model.front.map((g) => group(g, true))}
        {model.empty ? (
          <div className="px-2 py-3 text-[11px] text-muted-foreground" data-testid={`${testId}-family-empty`}>
            No {familyLabel(model.scope)} metrics{searching ? " match" : " here"} —{" "}
            <Hinted id="shared-metric-show-all"><button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => model.setScope("all")}>show all</button></Hinted>
          </div>
        ) : model.scoped.length === 0 && model.front.length === 0 && !model.keepMissing ? (
          <div className="px-2 py-3 text-[11px] text-muted-foreground text-center" data-testid={`${testId}-empty`}>No metrics match.</div>
        ) : (
          model.scoped.map((g) => group(g, false))
        )}
      </CommandList>
    </Command>
  );
}

export default function MetricPicker(props0: MetricPickerProps) {
  const props = withPriceOption(props0);
  const {
    mode = "single", value, selected = [], labelOf, testId, placeholder = "Select metric…",
    disabled, triggerClassName, triggerStyle, panelClassName = METRIC_PANEL_WIDTH, align = "start", side, triggerLabel, title, renderTrigger,
  } = props;
  const [open, setOpen] = useState(false);
  const label = (m: string) => (labelOf ? labelOf(m) : m);
  const text: ReactNode = triggerLabel !== undefined ? triggerLabel
    : mode === "multi"
      ? (selected.length === 0 ? placeholder : selected.length === 1 ? label(selected[0]) : `${selected.length} metrics`)
      : mode === "add" ? placeholder
      : (value ? label(value) : placeholder);
  const isPlaceholder = mode === "multi" ? selected.length === 0 : mode === "add" ? true : !value;
  // Hover hint on the default trigger: the shared catalog text plus, as its `read`
  // line, the host's `title` or the current selection (what the native title used to
  // show, incl. the full text of a truncated label). A custom `renderTrigger` carries
  // its own title / hint, so it is left untouched.
  const current = mode === "multi"
    ? (selected.length ? `Selected: ${selected.map(label).join(", ")}.` : undefined)
    : mode === "single" && value ? `Current: ${label(value)}.` : undefined;
  const triggerHint = { ...SHARED_PICKER_HINTS["shared-metric-trigger"], read: title ?? current };
  const defaultTrigger = (
    <button
      type="button"
      role="combobox"
      aria-expanded={open}
      disabled={disabled}
      style={triggerStyle}
      data-testid={testId}
      data-value={mode === "single" ? value ?? "" : undefined}
      className={cn(
        "h-7 min-w-0 inline-flex items-center justify-between gap-1 rounded-md border border-input bg-background px-2 text-xs hover:bg-muted/40 disabled:opacity-50 disabled:cursor-not-allowed",
        isPlaceholder && "text-muted-foreground",
        triggerClassName,
      )}
    >
      <span className="truncate">{text}</span>
      {mode === "single" && <EvHeldMark metric={value} className="ml-auto flex-shrink-0" />}
      <ChevronsUpDown className="w-3 h-3 opacity-50 flex-shrink-0" />
    </button>
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {renderTrigger ? (
        <PopoverTrigger asChild>{renderTrigger({ open })}</PopoverTrigger>
      ) : (
        <Hinted id="shared-metric-trigger" hint={triggerHint}><PopoverTrigger asChild>{defaultTrigger}</PopoverTrigger></Hinted>
      )}
      <PopoverContent className={cn("p-0", panelClassName)} align={align} side={side}>
        {open && <MetricPickerPanel {...props} mode={mode} onClose={() => setOpen(false)} />}
      </PopoverContent>
    </Popover>
  );
}
