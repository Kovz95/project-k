// Default per-company metrics, configurable on the Universe tab.
//
// Two slots, each with ordered rules (field + value → concrete metric, first
// match wins) and a fallback:
//   eps    → pseudo-metric "EPS (Default)"        (e.g. GB → EPRA EPS, else FFO FY2)
//   growth → pseudo-metric "EPS Growth (Default)" (e.g. GB → EPRA growth, else FY2 FFO Growth)
// Rules can target Ticker (per-company override), Region (ticker suffix), or
// any classification dimension. Shared data loaders resolve the pseudo-metrics
// per ticker at load time. Config persists in localStorage.
//
// The same choke points also resolve the cross-company fundamental concept
// metrics ("Reported · FFO per share (Q)", lib/metricCatalog) — a per-ticker
// pseudo-metric of a different kind, resolved from the server's concept map
// instead of the Universe-tab rules. isDefaultMetricName / resolveDefaultMetricFor /
// referencedMetricsFor cover both so every loader keeps ONE resolution path.
import { isReportedMetric, resolveReportedMetric, reportedMetricSources } from "@/lib/metricCatalog";

export interface DefaultMetricRule {
  field: string; // "ticker" | "region" | classification field
  value: string;
  metric: string;
}

export interface DefaultMetricConfig {
  rules: DefaultMetricRule[];
  fallback: string;
}

export const DEFAULT_METRIC_SLOTS = {
  eps: { pseudo: "EPS (Default)", label: "EPS FY2 (per share)", fallback: "FFO FY2" },
  epsFy1: { pseudo: "EPS FY1 (Default)", label: "EPS FY1 (per share)", fallback: "FFO FY1" },
  growth: { pseudo: "EPS Growth (Default)", label: "EPS growth FY2", fallback: "FY2 FFO Growth" },
  growthFy1: { pseudo: "EPS Growth FY1 (Default)", label: "EPS growth FY1", fallback: "FY1 FFO Growth" },
} as const;
export type DefaultSlot = keyof typeof DEFAULT_METRIC_SLOTS;
export const DEFAULT_SLOT_KEYS = Object.keys(DEFAULT_METRIC_SLOTS) as DefaultSlot[];

export const DEFAULT_EPS_METRIC = DEFAULT_METRIC_SLOTS.eps.pseudo;
export const DEFAULT_EPS_GROWTH_METRIC = DEFAULT_METRIC_SLOTS.growth.pseudo;

const STORAGE_KEY = "reit-viz-default-metrics-config";
const LEGACY_KEY = "reit-viz-default-eps-config"; // pre-growth single-slot shape

export const DEFAULT_EPS_FIELDS: { key: string; label: string }[] = [
  { key: "ticker", label: "Ticker" },
  { key: "region", label: "Region (ticker suffix)" },
  { key: "economy", label: "Economy" },
  { key: "sector", label: "Sector" },
  { key: "subsector", label: "Subsector" },
  { key: "industryGroup", label: "Industry Group" },
  { key: "industry", label: "Industry" },
  { key: "subindustry", label: "Subindustry" },
];

/** "PHP-GB" → "GB"; plain US symbols → "US". */
export function tickerRegion(ticker: string): string {
  const i = ticker.lastIndexOf("-");
  return i > 0 ? ticker.slice(i + 1) : "US";
}

function sanitize(cfg: any, fallback: string): DefaultMetricConfig {
  return {
    rules: Array.isArray(cfg?.rules)
      ? cfg.rules.filter((r: any) => r && r.field && r.value && r.metric)
      : [],
    fallback: typeof cfg?.fallback === "string" && cfg.fallback ? cfg.fallback : fallback,
  };
}

function buildConfigs(parsed: any): Record<DefaultSlot, DefaultMetricConfig> {
  const out = {} as Record<DefaultSlot, DefaultMetricConfig>;
  for (const k of DEFAULT_SLOT_KEYS) {
    out[k] = sanitize(parsed?.[k], DEFAULT_METRIC_SLOTS[k].fallback);
  }
  return out;
}

// Memoized: resolveDefaultMetricFor runs in per-ticker fetch loops (thousands
// of calls per screen), so re-reading + re-parsing localStorage every call is
// measurable main-thread waste. Invalidated on our own change event and on
// cross-tab storage events.
let configsCache: Record<DefaultSlot, DefaultMetricConfig> | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("default-eps-config-changed", () => { configsCache = null; });
  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_KEY || e.key === LEGACY_KEY) configsCache = null;
  });
}

export function getDefaultMetricConfigs(): Record<DefaultSlot, DefaultMetricConfig> {
  if (configsCache) return configsCache;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) return (configsCache = buildConfigs(JSON.parse(raw)));
    // Migrate the legacy single-slot (EPS-only) config once.
    const legacy = window.localStorage.getItem(LEGACY_KEY);
    if (legacy) {
      const migrated = buildConfigs({ eps: JSON.parse(legacy) });
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
      return (configsCache = migrated);
    }
    return (configsCache = buildConfigs(null));
  } catch {
    return buildConfigs(null);
  }
}

export function setDefaultMetricConfigs(cfgs: Record<DefaultSlot, DefaultMetricConfig>): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfgs));
    window.dispatchEvent(new Event("default-eps-config-changed"));
  } catch { /* storage unavailable */ }
}

/** All pseudo-metric names, in slot order — derive lists from this rather
 *  than hardcoding the strings so new slots reach every picker. */
export const DEFAULT_PSEUDO_METRIC_NAMES: string[] = DEFAULT_SLOT_KEYS.map(
  (k) => DEFAULT_METRIC_SLOTS[k].pseudo,
);

/**
 * Pseudo-metrics that are actually usable for the given ticker metas: offered
 * only when at least one ticker's resolved concrete metric appears in that
 * ticker's own `metrics` list. Keeps pickers from offering a default that
 * resolves to data-less metrics everywhere (which runs silently empty).
 * Optionally restrict to specific slots (e.g. growth-only pickers).
 */
export function availableDefaultPseudoMetrics(
  metas: Array<{ ticker: string; metrics?: unknown[] } & Record<string, any>>,
  slots: DefaultSlot[] = DEFAULT_SLOT_KEYS,
): string[] {
  if (!metas?.length) return [];
  const out: string[] = [];
  for (const slot of slots) {
    const pseudo = DEFAULT_METRIC_SLOTS[slot].pseudo;
    const usable = metas.some((m) => {
      const resolved = resolveDefaultMetricFor(pseudo, m);
      const list = m.metrics;
      return Array.isArray(list) && list.some((x: any) => (typeof x === "string" ? x : x?.name) === resolved);
    });
    if (usable) out.push(pseudo);
  }
  return out;
}

/** Which slot a metric name belongs to, or null for concrete metrics. */
export function defaultMetricSlot(metric: string | undefined | null): DefaultSlot | null {
  for (const k of DEFAULT_SLOT_KEYS) {
    if (metric === DEFAULT_METRIC_SLOTS[k].pseudo) return k;
  }
  return null;
}

/** True for a per-ticker pseudo-metric: a "(Default)" slot or a "Reported · <concept>" metric. */
export function isDefaultMetricName(metric: string | undefined | null): boolean {
  return defaultMetricSlot(metric) !== null || (!!metric && isReportedMetric(metric));
}

/** Every concrete metric the pseudo-metric can resolve to (for prefetching). */
export function referencedMetricsFor(pseudoMetric: string): string[] {
  const slot = defaultMetricSlot(pseudoMetric);
  if (!slot) return isReportedMetric(pseudoMetric) ? reportedMetricSources(pseudoMetric) : [pseudoMetric];
  const cfg = getDefaultMetricConfigs()[slot];
  return [...new Set([...cfg.rules.map((r) => r.metric), cfg.fallback].filter(Boolean))];
}

/** Name a virtual metric resolves to when the company has no row for it: NOT a
 *  pseudo-metric itself (so no loader recurses on it), not stored, not derived,
 *  not a "__" companion (so it never counts as backed) — every lookup is empty. */
export const UNMAPPED_PREFIX = "(unmapped) ";
export const isUnmappedMetricName = (name: string): boolean => name.startsWith(UNMAPPED_PREFIX);

/** Resolve the concrete metric for one ticker for a pseudo-metric name. A
 *  virtual metric the company can't resolve returns the "(unmapped) …"
 *  sentinel, never the pseudo name itself (that recursed forever). */
export function resolveDefaultMetricFor(
  pseudoMetric: string,
  meta: { ticker: string; [k: string]: any } | undefined
): string {
  const slot = defaultMetricSlot(pseudoMetric);
  if (!slot) return isReportedMetric(pseudoMetric) ? (resolveReportedMetric(pseudoMetric, meta?.ticker) ?? UNMAPPED_PREFIX + pseudoMetric) : pseudoMetric;
  const cfg = getDefaultMetricConfigs()[slot];
  if (meta) {
    for (const r of cfg.rules) {
      const v =
        r.field === "ticker" ? meta.ticker :
        r.field === "region" ? tickerRegion(meta.ticker) :
        meta[r.field];
      if (v && String(v) === r.value) return r.metric;
    }
  }
  return cfg.fallback;
}
