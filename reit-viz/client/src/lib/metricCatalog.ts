/**
 * Metric catalog of the parsed fundamentals (docs/fundamentals-parser-plan.md,
 * Phase 3) — GET /api/metric-catalog for the mode this page shows.
 *
 * The catalog says, per stored fundamental "<row> (Q)" / "<row> (FY)", which
 * category › sub-category it belongs to, its unit (so a pct row stored as a
 * fraction displays ×100 with "%"), its source, decimals and sheet order.
 * Formatting and categorisation helpers in dataService / metricCategories
 * consult it FIRST and fall back to the name rules for everything else, so no
 * existing metric changes.
 *
 * Loaded together with /api/tickers (dataService.getTickers awaits both), so
 * anything computed from the ticker list already sees the catalog; cleared
 * with the other caches after an upload.
 */
import { useSyncExternalStore } from "react";
import { API_BASE } from "@/lib/queryClient";
import { parseTransformName, parseFundamentalName, type TransformOutput } from "@shared/fundamentalTransforms";

/** One entry per company × row × cadence: the series is "<TICKER> · <row> (Q|FY)",
 *  so the same row name on two companies is two series with their own
 *  category, units and source. */
export interface CatalogEntry {
  /** "<TICKER> · <row>" */
  base: string;
  ticker: string;
  /** the sheet's row name */
  row: string;
  cadence: "Q" | "FY";
  kind: "fundamental";
  category: string;
  subcategory: string;
  unit: string;
  unitLabel: string;
  source: string;
  decimals: number;
  tickers: number;
  order: number;
}

export interface MetricCatalog {
  dataMode?: string;
  version: number;
  updatedAt: string;
  metrics: Record<string, CatalogEntry>;
  /** per company, in sheet order */
  categories: { ticker: string; name: string; order: number; subcategories: string[] }[];
}

export const TICKER_SEP = " · ";

export const EMPTY_METRIC_CATALOG: MetricCatalog = { version: 1, updatedAt: "", metrics: {}, categories: [] };

let catalog: MetricCatalog | null = null;
let inflight: Promise<MetricCatalog> | null = null;
let version = 0;
const listeners = new Set<() => void>();
const bump = () => { version++; for (const l of listeners) l(); };

export function loadMetricCatalog(force = false): Promise<MetricCatalog> {
  if (catalog && !force) return Promise.resolve(catalog);
  if (inflight && !force) return inflight;
  inflight = fetch(`${API_BASE || ""}/api/metric-catalog`)
    .then(async (r) => {
      const text = r.ok ? await r.text() : "";
      const j = text && !/^\s*</.test(text) ? JSON.parse(text) : null; // SPA fallback → empty
      return j && j.metrics && typeof j.metrics === "object" ? (j as MetricCatalog) : EMPTY_METRIC_CATALOG;
    })
    .catch(() => EMPTY_METRIC_CATALOG)
    .then((c) => { catalog = c; bump(); return c; })
    .finally(() => { inflight = null; });
  return inflight;
}

export function clearMetricCatalog(): void {
  catalog = null;
  bump();
}

export const getMetricCatalogSync = (): MetricCatalog | null => catalog;

/** React: the catalog (null until loaded); re-renders when it changes. */
export function useMetricCatalog(): MetricCatalog | null {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => catalog,
    () => catalog,
  );
}
export function useMetricCatalogVersion(): number {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => version,
    () => version,
  );
}

export const catalogEntry = (name: string): CatalogEntry | null => catalog?.metrics[name] ?? null;

// ── "Show transforms in pickers" (app setting, not data-scoped) ──
// When on, every metric picker that groups through metricCategories lists the
// QoQ / YoY / 2Y × % / Δpts / Δbps variants under each fundamental, so screens,
// scatter axes, heatmap columns and presets can pick one directly. Charts'
// Pick Series always has the ƒ popover regardless.
const SHOW_TRANSFORMS_KEY = "reit-viz:fundamentals:show-transforms";
let showTransforms: boolean | null = null;
export function getShowTransforms(): boolean {
  if (showTransforms === null) {
    try { showTransforms = localStorage.getItem(SHOW_TRANSFORMS_KEY) === "1"; } catch { showTransforms = false; }
  }
  return showTransforms;
}
export function setShowTransforms(on: boolean): void {
  showTransforms = on;
  try { localStorage.setItem(SHOW_TRANSFORMS_KEY, on ? "1" : "0"); } catch { /* ignore */ }
  bump();
}
export function useShowTransforms(): boolean {
  useMetricCatalogVersion();
  return getShowTransforms();
}

/** Picker group label for a catalog entry: "TICKER › Category › Sub-category". */
export function catalogCategoryLabel(e: Pick<CatalogEntry, "ticker" | "category" | "subcategory">): string {
  const cat = e.category || "Fundamentals";
  const head = e.ticker ? `${e.ticker} › ${cat}` : cat;
  return e.subcategory ? `${head} › ${e.subcategory}` : head;
}

export interface FundamentalInfo {
  kind: "fundamental" | "transform";
  /** stored base series ("Revenue (Q)") — the metric itself for a fundamental */
  base: string;
  entry: CatalogEntry;
  output?: TransformOutput;
  /** value is a percentage (shown with "%"); `multiplier` says whether it is stored as a fraction */
  isPercent: boolean;
  multiplier: number;
  suffix: string;
  decimals: number;
}

/**
 * Display rules for a parsed fundamental or one of its transforms, from the
 * catalog; null for every other metric (the name rules apply). Transforms are
 * computed in display units already: "%" is a percent, "Δbps" basis points,
 * "Δpts" the base's display unit (points for a pct base).
 */
export function fundamentalInfo(name: string): FundamentalInfo | null {
  if (!catalog) return null;
  const t = parseTransformName(name);
  if (t) {
    const entry = catalog.metrics[t.base];
    if (!entry) return null;
    const pctBase = entry.unit === "pct";
    if (t.output === "%") return { kind: "transform", base: t.base, entry, output: "%", isPercent: true, multiplier: 1, suffix: "%", decimals: 2 };
    if (t.output === "Δbps") return { kind: "transform", base: t.base, entry, output: "Δbps", isPercent: false, multiplier: 1, suffix: " bps", decimals: 0 };
    return { kind: "transform", base: t.base, entry, output: "Δpts", isPercent: false, multiplier: 1, suffix: pctBase ? " pts" : "", decimals: pctBase ? 2 : entry.decimals };
  }
  const entry = catalog.metrics[name];
  if (!entry) return null;
  if (entry.unit === "pct") return { kind: "fundamental", base: name, entry, isPercent: true, multiplier: 100, suffix: "%", decimals: entry.decimals };
  if (entry.unit === "bps") return { kind: "fundamental", base: name, entry, isPercent: false, multiplier: 1, suffix: " bps", decimals: entry.decimals };
  return { kind: "fundamental", base: name, entry, isPercent: false, multiplier: 1, suffix: "", decimals: entry.decimals };
}

/** True when the catalog says this stored base is a percent (fraction-stored) row. */
export const catalogIsPercent = (base: string): boolean => catalog?.metrics[base]?.unit === "pct";

/** "Revenue (Q)" → true when the catalog lists it (a projected fundamental). */
export const isCatalogFundamental = (name: string): boolean => !!catalog?.metrics[name] && !!parseFundamentalName(name);

/** Sort position of a catalog group label "TICKER › Category › Sub" (company
 *  sheet order, then category order, then sub-category order); null for
 *  non-catalog labels. */
export function catalogGroupOrder(label: string): [number, number] | null {
  if (!catalog) return null;
  const parts = label.split(" › ");
  const [ticker, cat, sub] = parts.length >= 2 ? parts : ["", parts[0], undefined];
  const c = catalog.categories.find((x) => (x.ticker ?? "") === ticker && (x.name || "Fundamentals") === cat);
  if (!c) return null;
  return [c.order, sub ? Math.max(0, c.subcategories.indexOf(sub)) + 1 : 0];
}
