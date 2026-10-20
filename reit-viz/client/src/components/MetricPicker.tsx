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
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Command, CommandInput, CommandList, CommandItem } from "@/components/ui/command";
import { Checkbox } from "@/components/ui/checkbox";
import { Check, ChevronDown, ChevronsUpDown } from "lucide-react";
import { groupMetricsByCategory } from "@/lib/metricCategories";
import { useMetricCatalogVersion, useShowTransforms } from "@/lib/metricCatalog";
import { useMetricUniverse } from "@/lib/metricUniverse";
import { useMetricCoverage, filterGroupsByCoverage } from "@/lib/useMetricCoverage";
import {
  useMetricFamilyScope, countFamilies, scopeGroups, visibleFamilyTabs, searchGroups, familyLabel,
  type MetricGroup, type FamilyScope,
} from "@/lib/useMetricFamilyScope";
import MetricFamilyTabs from "@/components/MetricFamilyTabs";
import { cn } from "@/lib/utils";

export type MetricPickerMode = "single" | "multi" | "add";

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
  /** Offer only metrics these names have current data for (pairs "A/B" ok). */
  symbols?: readonly (string | null | undefined)[];
  coverageMode?: "all" | "any";
  /** Display label (defaults to the metric name). */
  labelOf?: (metric: string) => string;
  /** Custom row body (after the check / checkbox). */
  renderItem?: (metric: string) => ReactNode;
  /** Show the family tabs (default true; off for tiny curated lists). */
  families?: boolean;
  /** A "none" row at the top; picking it calls onChange(""). */
  allowEmpty?: string | false;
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
  /** Tailwind width class for the panel (default w-[380px]). */
  panelClassName?: string;
  align?: "start" | "center" | "end";
  side?: "top" | "bottom" | "left" | "right";
  /** Trigger text override (multi mode summarises by default). */
  triggerLabel?: ReactNode;
  title?: string;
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
  const include = p.include, exclude = p.exclude;
  const narrowed = useMemo(() => {
    if (!include && !(exclude && exclude.length)) return baseGroups;
    const ex = new Set(exclude ?? []);
    return baseGroups
      .map((g) => ({ ...g, metrics: g.metrics.filter((m) => (!include || include(m, g.category)) && !ex.has(m)) }))
      .filter((g) => g.metrics.length > 0);
  }, [baseGroups, include, exclude]);
  const allNames = useMemo(() => narrowed.flatMap((g) => g.metrics), [narrowed]);
  const cov = useMetricCoverage([...(p.symbols ?? [])], allNames, p.coverageMode ?? "all");
  const covered = useMemo(() => (p.symbols && p.symbols.some(Boolean) ? filterGroupsByCoverage(narrowed, cov, p.keep) : narrowed), [narrowed, cov, p.symbols, p.keep]);

  const [scope, setScope] = useMetricFamilyScope();
  const familiesOn = p.families !== false;
  const effectiveScope: FamilyScope = familiesOn ? scope : "all";
  const totals = useMemo(() => countFamilies(covered), [covered]);
  const tabs = useMemo(() => visibleFamilyTabs(totals, effectiveScope), [totals, effectiveScope]);
  const searched = useMemo(() => searchGroups(covered, p.query, p.labelOf), [covered, p.query, p.labelOf]);
  const counts = useMemo(() => countFamilies(searched), [searched]);
  const scoped = useMemo(() => scopeGroups(searched, effectiveScope), [searched, effectiveScope]);
  const front = useMemo(() => (p.frontGroups ? searchGroups(p.frontGroups, p.query, p.labelOf) : []), [p.frontGroups, p.query, p.labelOf]);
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

/** The panel body (tabs + search + list) without a popover — for inline
 *  hosts (floating menus, side panels). */
export function MetricPickerPanel(props: MetricPickerProps & { onClose?: () => void; autoFocus?: boolean }) {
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
        {renderItem ? renderItem(m) : <span className="truncate">{label(m)}</span>}
      </CommandItem>
    );
  };
  const group = (g: MetricGroup, pinned: boolean) => {
    const isCollapsed = !searching && collapsed.has(g.category);
    return (
      <div key={(pinned ? "front:" : "") + g.category} data-testid={`${testId}-group`}>
        <button
          type="button"
          className="flex items-center gap-1 w-full text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground px-2 py-1 hover:bg-accent hover:text-foreground sticky top-0 bg-popover z-[1]"
          onClick={() => toggleCat(g.category)}
          data-testid={`${testId}-cat-${g.category}`}
          data-collapsed={isCollapsed ? "1" : undefined}
        >
          <ChevronDown className={`w-3 h-3 flex-shrink-0 transition-transform ${isCollapsed ? "-rotate-90" : ""}`} />
          <span className="truncate">{g.category}</span>
          <span className="ml-auto font-mono text-[9px] opacity-60">{g.metrics.length}</span>
        </button>
        {!isCollapsed && g.metrics.map((m) => row(m))}
      </div>
    );
  };

  return (
    <Command shouldFilter={false} loop className="bg-transparent" data-testid={`${testId}-panel`}>
      <CommandInput
        placeholder="Search metrics…"
        value={query}
        onValueChange={setQuery}
        className="h-8 text-xs"
        autoFocus={props.autoFocus}
        data-testid={`${testId}-search`}
      />
      {model.showTabs && (
        <div className="px-1.5 pt-1.5">
          <MetricFamilyTabs scope={model.scope} onChange={model.setScope} counts={model.counts} tabs={model.tabs} testIdPrefix={`${testId}-family`} />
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
            {row(keep, "opacity-70")}
          </div>
        )}
        {model.front.map((g) => group(g, true))}
        {model.empty ? (
          <div className="px-2 py-3 text-[11px] text-muted-foreground" data-testid={`${testId}-family-empty`}>
            No {familyLabel(model.scope)} metrics{searching ? " match" : " here"} —{" "}
            <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => model.setScope("all")}>show all</button>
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

export default function MetricPicker(props: MetricPickerProps) {
  const {
    mode = "single", value, selected = [], labelOf, testId, placeholder = "Select metric…",
    disabled, triggerClassName, panelClassName = "w-[380px]", align = "start", side, triggerLabel, title,
  } = props;
  const [open, setOpen] = useState(false);
  const label = (m: string) => (labelOf ? labelOf(m) : m);
  const text: ReactNode = triggerLabel !== undefined ? triggerLabel
    : mode === "multi"
      ? (selected.length === 0 ? placeholder : selected.length === 1 ? label(selected[0]) : `${selected.length} metrics`)
      : mode === "add" ? placeholder
      : (value ? label(value) : placeholder);
  const isPlaceholder = mode === "multi" ? selected.length === 0 : mode === "add" ? true : !value;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          data-testid={testId}
          data-value={mode === "single" ? value ?? "" : undefined}
          title={title ?? (mode === "multi" ? selected.map(label).join(", ") : typeof text === "string" ? text : undefined)}
          className={cn(
            "h-7 min-w-0 inline-flex items-center justify-between gap-1 rounded-md border border-input bg-background px-2 text-xs hover:bg-muted/40 disabled:opacity-50 disabled:cursor-not-allowed",
            isPlaceholder && "text-muted-foreground",
            triggerClassName,
          )}
        >
          <span className="truncate">{text}</span>
          <ChevronsUpDown className="w-3 h-3 opacity-50 flex-shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent className={cn("p-0", panelClassName)} align={align} side={side}>
        {open && <MetricPickerPanel {...props} mode={mode} onClose={() => setOpen(false)} />}
      </PopoverContent>
    </Popover>
  );
}
