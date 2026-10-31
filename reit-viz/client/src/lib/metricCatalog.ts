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
import { parseTransformName, parseFundamentalName, type TransformOutput, type Cadence } from "@shared/fundamentalTransforms";
import { CONCEPTS, CONCEPT_BY_ID, conceptMetricName, parseConceptMetric, resolveConceptMetricName, isFlowConcept, type ConceptMap, type ConceptDef } from "@shared/fundamentalConcepts";
import { REPORTED_DERIVED_NAMES, isReportedDerivedName, reportedDerivedMapped, scopedReportedName } from "@shared/derivedMetrics";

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
  /** cross-company concept this row stands for (shared/fundamentalConcepts), when mapped */
  concept?: string;
  conceptSource?: "override" | "sheet" | "auto";
}

export interface MetricCatalog {
  dataMode?: string;
  version: number;
  updatedAt: string;
  metrics: Record<string, CatalogEntry>;
  /** per company, in sheet order */
  categories: { ticker: string; name: string; order: number; subcategories: string[] }[];
  /** per company: concept id → the mapped row (docs/fundamentals-integration-plan.md, Phase A) */
  concepts?: ConceptMap;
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

// ── Cross-company concepts ("Reported · FFO per share (Q)") ──
// A virtual metric that stands for each company's own row of that concept.
// Resolution goes through the catalog's concept map; the virtual name is what
// pickers, screens and saved layouts hold, so one column can rank every
// covered company on the same thing.
export const REPORTED_CATEGORY = "Reported (cross-company)";
const CONCEPT_DECIMALS: Record<string, number> = { usd_m: 1, usd: 2, pct: 2, bps: 0, mult: 2, count: 0, shares_m: 1, area: 0, duration: 1, raw: 2 };

/** The company's row for a concept id ("DLR" + "ffo_ps" → "Core FFO per share ex promote"), or null. */
export function conceptRowFor(ticker: string, conceptId: string): string | null {
  return catalog?.concepts?.[ticker.toUpperCase()]?.[conceptId]?.row ?? null;
}

/** "Reported · FFO per share (Q) YoY %" for DLR → "DLR · Core FFO per share ex promote (Q) YoY %", and a reported × market
 *  ratio ("P / Reported FFO (TTM)") → its company-scoped form "P / Reported FFO (TTM) @ DLR" when every concept leg is
 *  mapped; null when the name isn't virtual or the company has no row for it. */
export function resolveReportedMetric(name: string, ticker: string | undefined | null): string | null {
  if (!ticker) return null;
  const t = ticker.toUpperCase();
  if (isReportedDerivedName(name)) return reportedDerivedMapped(name, (id) => !!conceptRowFor(t, id)) ? scopedReportedName(name, t) : null;
  if (!name.startsWith("Reported · ")) return null;
  return resolveConceptMetricName(name, t, (id) => catalog?.concepts?.[t]?.[id]?.row);
}

/** A per-company VIRTUAL metric the server and the client resolve alike: a concept metric, a reported × market
 *  ratio or a guidance-walk series. */
export const isReportedMetric = (name: string): boolean => (name.startsWith("Reported · ") && parseConceptMetric(name) !== null) || isReportedDerivedName(name);

/** Companies that map what a virtual derived name needs (every ratio leg; the guidance rows + FY actual). */
export function reportedRatioTickers(name: string): string[] {
  if (!isReportedDerivedName(name) || !catalog?.concepts) return [];
  return Object.keys(catalog.concepts).filter((t) => reportedDerivedMapped(name, (id) => !!conceptRowFor(t, id)));
}

/** TTM (trailing-twelve-month sum) makes sense for FLOW rows only: a mapped flow concept, or an unmapped
 *  dollar-total row that isn't a balance-sheet level by name / category. */
export function ttmEligible(base: string): boolean {
  const p = parseConceptMetric(base);
  if (p) return p.cadence === "Q" && isFlowConcept(p.concept.id);
  const e = catalog?.metrics[base];
  if (!e || e.cadence !== "Q") return false;
  if (e.concept) return isFlowConcept(e.concept);
  if (e.unit !== "usd_m") return false;
  return !/debt|asset|cash( and|$| &)|equity|backlog|capacity|outstanding|balance|book value|nav\b|liabilit|borrowing|undrawn|availab/i.test(`${e.row} ${e.category} ${e.subcategory}`);
}

/** Companies that map a concept (and have the cadence's series). */
export function conceptTickers(conceptId: string, cadence?: Cadence): string[] {
  if (!catalog?.concepts) return [];
  const out: string[] = [];
  for (const [t, m] of Object.entries(catalog.concepts)) {
    const row = m[conceptId]?.row;
    if (!row) continue;
    if (cadence && !catalog.metrics[`${t} · ${row} (${cadence})`]) continue;
    out.push(t);
  }
  return out;
}

/** Every virtual metric at least one company backs: concept metrics ("Reported · <label> (Q|FY)", vocabulary
 *  order) then the reported × market ratios whose concept legs some company maps. */
export function reportedMetricNames(): string[] {
  if (!catalog?.concepts) return [];
  const out: string[] = [];
  for (const c of CONCEPTS) {
    for (const cad of ["Q", "FY"] as Cadence[]) if (conceptTickers(c.id, cad).length) out.push(conceptMetricName(c.id, cad));
  }
  for (const r of REPORTED_DERIVED_NAMES) if (reportedRatioTickers(r).length) out.push(r);
  return out;
}

/** Every per-company series a virtual metric can resolve to (prefetch / batch fan-out). */
export function reportedMetricSources(name: string): string[] {
  if (isReportedDerivedName(name)) return reportedRatioTickers(name).map((t) => scopedReportedName(name, t));
  const p = parseConceptMetric(name);
  if (!p || !catalog?.concepts) return [];
  const out: string[] = [];
  for (const [t, m] of Object.entries(catalog.concepts)) {
    const row = m[p.concept.id]?.row;
    if (row && catalog.metrics[`${t} · ${row} (${p.cadence})`]) out.push(`${t} · ${row} (${p.cadence})${p.transformSuffix}`);
  }
  return out;
}

export const conceptDef = (id: string): ConceptDef | undefined => CONCEPT_BY_ID[id];

/** A synthetic catalog entry for a virtual concept base ("Reported · Occupancy (Q)"), so the
 *  formatting / grouping helpers treat it like any parsed fundamental (unit = the concept's). */
function conceptEntry(name: string): CatalogEntry | null {
  const p = parseConceptMetric(name);
  if (!p || p.transformSuffix) return null;
  const unit = p.concept.units[0];
  const unitLabel = unit === "usd_m" ? "$m" : unit === "usd" ? "$" : unit === "pct" ? "%" : unit === "mult" ? "x" : unit === "shares_m" ? "sh (m)" : unit === "bps" ? "bps" : unit === "count" ? "#" : "";
  return {
    base: `Reported · ${p.concept.label}`, ticker: "", row: p.concept.label, cadence: p.cadence, kind: "fundamental",
    category: REPORTED_CATEGORY, subcategory: "", unit, unitLabel, source: "concept map",
    decimals: CONCEPT_DECIMALS[unit] ?? 2, tickers: conceptTickers(p.concept.id, p.cadence).length,
    order: CONCEPTS.indexOf(p.concept) * 2 + (p.cadence === "FY" ? 1 : 0), concept: p.concept.id,
  };
}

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
    const entry = catalog.metrics[t.base] ?? conceptEntry(t.base);
    if (!entry) return null;
    const pctBase = entry.unit === "pct";
    // the plain TTM sum keeps the base's unit and formatting
    if (!t.output) return { kind: "transform", base: t.base, entry, isPercent: pctBase, multiplier: pctBase ? 100 : 1, suffix: pctBase ? "%" : entry.unit === "bps" ? " bps" : "", decimals: entry.decimals };
    // acceleration: points of the first-order output (never a percentage of anything)
    if (t.second) return { kind: "transform", base: t.base, entry, output: t.output, isPercent: false, multiplier: 1, suffix: t.output === "Δbps" ? " bps" : " pts", decimals: 2 };
    if (t.output === "%") return { kind: "transform", base: t.base, entry, output: "%", isPercent: true, multiplier: 1, suffix: "%", decimals: 2 };
    if (t.output === "Δbps") return { kind: "transform", base: t.base, entry, output: "Δbps", isPercent: false, multiplier: 1, suffix: " bps", decimals: 0 };
    return { kind: "transform", base: t.base, entry, output: "Δpts", isPercent: false, multiplier: 1, suffix: pctBase ? " pts" : "", decimals: pctBase ? 2 : entry.decimals };
  }
  const entry = catalog.metrics[name] ?? conceptEntry(name);
  if (!entry) return null;
  if (entry.unit === "pct") return { kind: "fundamental", base: name, entry, isPercent: true, multiplier: 100, suffix: "%", decimals: entry.decimals };
  if (entry.unit === "bps") return { kind: "fundamental", base: name, entry, isPercent: false, multiplier: 1, suffix: " bps", decimals: entry.decimals };
  return { kind: "fundamental", base: name, entry, isPercent: false, multiplier: 1, suffix: "", decimals: entry.decimals };
}

/** True when the catalog says this stored base is a percent (fraction-stored) row. */
export const catalogIsPercent = (base: string): boolean => catalog?.metrics[base]?.unit === "pct";

/** "Revenue (Q)" → true when the catalog lists it (a projected fundamental) — or a virtual concept metric. */
export const isCatalogFundamental = (name: string): boolean => (!!catalog?.metrics[name] && !!parseFundamentalName(name)) || isReportedMetric(name);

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
