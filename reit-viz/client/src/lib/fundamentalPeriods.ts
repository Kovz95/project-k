/**
 * Period labels for plotted fundamentals (docs/fundamentals-parser-plan.md,
 * Phase 4): a print of "<row> (Q)" sits on its report date; surfaces want
 * "2Q26" (chip) or "2Q26 · ends 2026-06-30 · reported 2026-07-23" (readout)
 * next to the value.
 *
 * ONE request — GET /api/fundamentals/periods — gives every company's periods
 * with the axis date each print was stamped on (the projection's own rule),
 * cached for the session (cleared with the data caches / on data-mode
 * switches). Everything below is a lookup over it:
 *   periodOfPrint(ticker, cadence, date)  the period stamped on that date
 *   periodAsOf(ticker, cadence, asOf)     the latest period printed at/before asOf
 *   fundamentalPeriodTexts(ticker)        time → readout text (Charts)
 * plus useFundamentalPeriods() so tables can label cells synchronously.
 */
import { useSyncExternalStore } from "react";
import { API_BASE } from "@/lib/queryClient";
import { getMetricCatalogSync, loadMetricCatalog, fundamentalInfo } from "@/lib/metricCatalog";
import type { Cadence } from "@shared/fundamentalTransforms";

export interface StampedPeriod {
  label: string;
  end: string;
  reported: string | null;
  /** axis date the print sits on (null: outside this mode's history) */
  print: string | null;
}
export interface CompanyPeriods { fiscalYearEndMonth: number; Q: StampedPeriod[]; FY: StampedPeriod[] }
export type AllPeriods = Record<string, CompanyPeriods>;

export interface PeriodLabel {
  /** "2Q26" / "FY25" */
  label: string;
  /** "2Q26 · ends 2026-06-30 · reported 2026-07-23" */
  full: string;
  /** axis date of the print */
  print: string;
}

const fullText = (p: StampedPeriod): string => {
  const parts = [p.label, `ends ${p.end}`];
  if (p.reported) parts.push(`reported ${p.reported}`);
  return parts.join(" · ");
};

// ── store ──
let loaded: AllPeriods | null = null;
let inflight: Promise<AllPeriods> | null = null;
const listeners = new Set<() => void>();
const notify = () => { for (const l of listeners) l(); };

/** All companies' periods (empty when no fundamentals / no catalog). */
export function loadFundamentalPeriods(): Promise<AllPeriods> {
  if (loaded) return Promise.resolve(loaded);
  if (inflight) return inflight;
  inflight = (async () => {
    const cat = getMetricCatalogSync() ?? (await loadMetricCatalog().catch(() => null));
    // An empty catalog means no table at all: no request.
    if (!cat || !Object.keys(cat.metrics).length) return {} as AllPeriods;
    try {
      const r = await fetch(`${API_BASE || ""}/api/fundamentals/periods`);
      const text = r.ok ? await r.text() : "";
      const j = text && !/^\s*</.test(text) ? JSON.parse(text) : null; // SPA fallback → none
      return (j && j.tickers && typeof j.tickers === "object" ? j.tickers : {}) as AllPeriods;
    } catch { return {} as AllPeriods; }
  })()
    .then((p) => { loaded = p; loadedAt = Date.now(); notify(); return p; })
    .finally(() => { inflight = null; });
  return inflight;
}

// ── staying current in a long-open tab ──
// An upload in another tab / by the nightly jobs changes the store without
// this tab hearing about it, so the Reported columns (Universe › Workbook,
// Global) re-ask the server when the tab comes back after a while and on an
// hourly beat while visible. Silent: keeps the old value on a failed fetch and
// only notifies when the body actually changed.
let loadedAt = 0;
let lastBody = "";
const STALE_MS = 30 * 60 * 1000;
async function refreshFundamentalPeriods(): Promise<void> {
  if (inflight || !loaded) return;
  try {
    const r = await fetch(`${API_BASE || ""}/api/fundamentals/periods`, { cache: "no-store" });
    const text = r.ok ? await r.text() : "";
    if (!text || /^\s*</.test(text)) return;
    loadedAt = Date.now();
    if (text === lastBody) return;
    const j = JSON.parse(text);
    if (!j || typeof j.tickers !== "object") return;
    const first = !lastBody;
    lastBody = text;
    const next = j.tickers as AllPeriods;
    if (first && JSON.stringify(next) === JSON.stringify(loaded)) return;
    loaded = next;
    notify();
  } catch { /* keep what we have */ }
}
if (typeof document !== "undefined") {
  const maybeRefresh = () => { if (document.visibilityState === "visible" && loaded && Date.now() - loadedAt > STALE_MS) void refreshFundamentalPeriods(); };
  document.addEventListener("visibilitychange", maybeRefresh);
  setInterval(() => { if (document.visibilityState === "visible" && loaded && listeners.size) void refreshFundamentalPeriods(); }, 60 * 60 * 1000);
}
export const getFundamentalPeriodsSync = (): AllPeriods | null => loaded;

/** React: the periods (null until loaded); kicks off the load. */
export function useFundamentalPeriods(): AllPeriods | null {
  const v = useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => loaded,
    () => loaded,
  );
  if (!v && !inflight) void loadFundamentalPeriods();
  return v;
}

export function clearFundamentalPeriodCache(): void {
  loaded = null;
  inflight = null;
  lastBody = "";
  notify();
}

// ── lookups ──
export async function fundamentalTickers(): Promise<Set<string>> {
  return new Set(Object.keys(await loadFundamentalPeriods()));
}
export async function hasFundamentals(ticker: string): Promise<boolean> {
  return (await fundamentalTickers()).has(ticker.toUpperCase());
}

/** The company's most recent print across both cadences (by print date), or null when it has none. */
export function latestPrint(all: AllPeriods | null, ticker: string): PeriodLabel | null {
  const c = all?.[ticker.toUpperCase()];
  if (!c) return null;
  let best: StampedPeriod | undefined;
  for (const p of [...c.Q, ...c.FY]) if (p.print && (!best || p.print > best.print!)) best = p;
  return toLabel(best);
}

const toLabel = (p: StampedPeriod | undefined): PeriodLabel | null =>
  p && p.print ? { label: p.label, full: fullText(p), print: p.print } : null;

/** The period whose print sits on `date` (YYYY-MM-DD, time part ignored). */
export function periodOfPrint(all: AllPeriods | null, ticker: string, cadence: Cadence, date: string): PeriodLabel | null {
  const c = all?.[ticker.toUpperCase()];
  if (!c) return null;
  const d = date.slice(0, 10);
  // later period wins a shared print date (same rule as the projection)
  for (let i = c[cadence].length - 1; i >= 0; i--) if (c[cadence][i].print === d) return toLabel(c[cadence][i]);
  return null;
}

/** The latest period printed at or before `asOf` (default: the latest print). */
export function periodAsOf(all: AllPeriods | null, ticker: string, cadence: Cadence, asOf?: string | null): PeriodLabel | null {
  const c = all?.[ticker.toUpperCase()];
  if (!c) return null;
  const d = asOf ? asOf.slice(0, 10) : null;
  let best: StampedPeriod | undefined;
  for (const p of c[cadence]) {
    if (!p.print || (d && p.print > d)) continue;
    if (!best || p.print >= best.print!) best = p;
  }
  return toLabel(best);
}

/** Cadence + company of a metric name when it is a parsed fundamental (or a
 *  transform of one); null otherwise. */
export function fundamentalCadence(metric: string, ticker?: string | null): { ticker: string; cadence: Cadence } | null {
  const info = fundamentalInfo(metric);
  if (!info) return null;
  // A cross-company concept metric ("Reported · …") has no company of its own: the caller's row does.
  const t = info.entry.ticker || (ticker ?? "");
  return t ? { ticker: t, cadence: info.entry.cadence } : null;
}

/** Chip text for a metric's value: by the value's date when known, else the
 *  latest print at/before `asOf`. The company is the catalog entry's, or
 *  `ticker` for a cross-company concept metric. */
export function periodLabelFor(all: AllPeriods | null, metric: string, date?: string | null, asOf?: string | null, ticker?: string | null): PeriodLabel | null {
  const fc = fundamentalCadence(metric, ticker);
  if (!fc) return null;
  return date ? periodOfPrint(all, fc.ticker, fc.cadence, date) : periodAsOf(all, fc.ticker, fc.cadence, asOf);
}

type PeriodText = Map<string, string>; // time (YYYY-MM-DD) → readout text
/** time → "2Q25 · ends 2025-06-30 · reported 2025-07-30" for each print of the ticker's fundamentals. */
export async function fundamentalPeriodTexts(ticker: string): Promise<Record<Cadence, PeriodText>> {
  const out: Record<Cadence, PeriodText> = { Q: new Map(), FY: new Map() };
  const key = ticker.toUpperCase();
  if (!key || key.includes("/") || key.includes("BASKET:")) return out;
  const c = (await loadFundamentalPeriods())[key];
  if (!c) return out;
  for (const cad of ["Q", "FY"] as Cadence[]) {
    for (const p of c[cad]) if (p.print) out[cad].set(p.print, fullText(p));
  }
  return out;
}
