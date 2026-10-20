/**
 * The All | Market | Fundamentals | Other scope shared by every metric picker
 * (docs/metric-picker-rollout-plan.md §2.2). ONE app-wide persisted value:
 * choose Fundamentals once and every picker opens there. A module-level
 * store (useSyncExternalStore) keeps open pickers in sync.
 *
 * Helpers here are pure so the Sidebar's inline list and the shared
 * MetricPicker popover share one implementation of the counting / scoping /
 * tab-visibility rules.
 */
import { useCallback, useSyncExternalStore } from "react";
import { METRIC_FAMILIES, categoryFamily, type MetricFamily } from "@/lib/metricCategories";

export type FamilyScope = MetricFamily | "all";
export type MetricGroup = { category: string; metrics: string[] };
export type FamilyCounts = Record<FamilyScope, number>;

export const METRIC_FAMILY_LS_KEY = "reit-viz.metricFamily.v1";
/** Pre-rollout key the Charts sidebar used (2d45735); migrated on first read. */
const LEGACY_LS_KEY = "reit-viz.sidebarMetricFamily.v1";

const isScope = (v: unknown): v is FamilyScope => v === "all" || v === "market" || v === "fundamental" || v === "other";

function readInitial(): FamilyScope {
  try {
    const raw = localStorage.getItem(METRIC_FAMILY_LS_KEY);
    if (isScope(raw)) return raw;
    const legacy = localStorage.getItem(LEGACY_LS_KEY);
    if (isScope(legacy)) {
      localStorage.setItem(METRIC_FAMILY_LS_KEY, legacy);
      localStorage.removeItem(LEGACY_LS_KEY);
      return legacy;
    }
  } catch {}
  return "all";
}

let scope: FamilyScope | null = null;
const listeners = new Set<() => void>();
function getScope(): FamilyScope {
  if (scope === null) scope = readInitial();
  return scope;
}
export function setMetricFamilyScope(next: FamilyScope) {
  if (next === getScope()) return;
  scope = next;
  try { localStorage.setItem(METRIC_FAMILY_LS_KEY, next); } catch {}
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** [scope, setScope] — app-wide, persisted. */
export function useMetricFamilyScope(): [FamilyScope, (s: FamilyScope) => void] {
  const s = useSyncExternalStore(subscribe, getScope, () => "all" as FamilyScope);
  const set = useCallback((n: FamilyScope) => setMetricFamilyScope(n), []);
  return [s, set];
}

/** Per-family row counts of a grouped list (All = sum). */
export function countFamilies(groups: readonly MetricGroup[]): FamilyCounts {
  const counts: FamilyCounts = { all: 0, market: 0, fundamental: 0, other: 0 };
  for (const g of groups) {
    counts[categoryFamily(g.category)] += g.metrics.length;
    counts.all += g.metrics.length;
  }
  return counts;
}

/** Keep only the groups in `scope` ("all" = unchanged). */
export function scopeGroups<G extends MetricGroup>(groups: readonly G[], scope: FamilyScope): G[] {
  if (scope === "all") return [...groups];
  return groups.filter((g) => categoryFamily(g.category) === scope);
}

/** Tabs to show besides All: families with rows (judged on the UNSEARCHED
 *  list so the row stays put while typing) plus the persisted scope even when
 *  it is empty here, so the user can see why the list is empty and switch. */
export function visibleFamilyTabs(totals: FamilyCounts, scope: FamilyScope): Array<{ key: MetricFamily; label: string }> {
  return METRIC_FAMILIES.filter((f) => totals[f.key] > 0 || f.key === scope);
}

/** Case-insensitive substring search over metric names (and optional labels). */
export function searchGroups<G extends MetricGroup>(groups: readonly G[], query: string, labelOf?: (m: string) => string): G[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...groups];
  const out: G[] = [];
  for (const g of groups) {
    const catHit = g.category.toLowerCase().includes(q);
    const ms = catHit ? g.metrics : g.metrics.filter((m) => m.toLowerCase().includes(q) || (labelOf ? labelOf(m).toLowerCase().includes(q) : false));
    if (ms.length) out.push({ ...g, metrics: ms });
  }
  return out;
}

export function familyLabel(scope: FamilyScope): string {
  return scope === "all" ? "all" : (METRIC_FAMILIES.find((f) => f.key === scope)?.label.toLowerCase() ?? scope);
}

export const FAMILY_TITLES: Record<FamilyScope, string> = {
  all: "Every metric",
  market: "Price, volume, multiples, yields, performance, volatility, ratings",
  fundamental: "Parsed fundamentals, estimates, guidance, reported, growth, dividends, NAV / leverage",
  other: "Metrics no rule recognised",
};
