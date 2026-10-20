/**
 * Parsed fundamentals — on-disk store SHARED by both data modes
 * (docs/fundamentals-parser-plan.md). A fundamentals workbook is vendor-neutral,
 * so one upload serves Bloomberg and FactSet alike; only the projection onto
 * each mode's own daily axis is per mode (project.ts).
 *
 *   data/fundamentals/<T>.json        period table per company (source of truth)
 *   data/metric-catalog.json          workbook-wide metric metadata
 *   data/fundamentals-sources.json    upload log
 *
 * The tables are what scripts/parse_fundamentals.py writes; this module merges
 * or replaces them, keeps the catalog in step, and re-dates periods when the
 * user overrides a company's fiscal year end in the preview.
 */
import fs from "fs";
import path from "path";
import type { Cadence } from "@shared/fundamentalTransforms";

export interface Period {
  label: string;
  fiscalYear: number;
  fiscalQuarter: number | null;
  /** calendar period end, ISO */
  end: string;
  /** report date from the sheet's report-date row, ISO, or null */
  reported: string | null;
  stamp: "row" | null;
}

export interface MetricMeta {
  unit: string;
  unitLabel: string;
  source: string;
  category: string;
  subcategory: string;
}

export interface PeriodTable {
  ticker: string;
  sheet: string;
  fiscalYearEndMonth: number;
  fyeSource: string;
  periods: Record<Cadence, Period[]>;
  values: Record<string, Record<Cadence, (number | null)[]>>;
  metricMeta: Record<string, MetricMeta>;
  order: string[];
}

export interface CatalogEntry {
  base: string;
  cadence: Cadence;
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

export interface Catalog {
  version: 1;
  updatedAt: string;
  metrics: Record<string, CatalogEntry>;
  categories: { name: string; order: number; subcategories: string[] }[];
}

export interface UploadRecord {
  workbook: string;
  uploadedAt: string;
  mergeMode: "merge" | "replace";
  fileSize: number;
  tickers: string[];
  metrics: number;
  firstPeriod: string | null;
  lastPeriod: string | null;
}

export interface SourcesFile {
  uploads: UploadRecord[];
  byTicker: Record<string, { workbook: string; uploadedAt: string }>;
}

export const EMPTY_CATALOG: Catalog = { version: 1, updatedAt: "", metrics: {}, categories: [] };

export const tablesDir = (dataDir: string) => path.join(dataDir, "fundamentals");
export const catalogFile = (dataDir: string) => path.join(dataDir, "metric-catalog.json");
export const sourcesFile = (dataDir: string) => path.join(dataDir, "fundamentals-sources.json");

function readJSON<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function writeJSON(file: string, value: unknown, pretty = false): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + ".tmp", pretty ? JSON.stringify(value, null, 1) : JSON.stringify(value));
  fs.renameSync(file + ".tmp", file);
}

export function readCatalog(dataDir: string): Catalog {
  const c = readJSON<Catalog>(catalogFile(dataDir), EMPTY_CATALOG);
  return c && c.metrics ? c : EMPTY_CATALOG;
}

export function readSources(dataDir: string): SourcesFile {
  const s = readJSON<SourcesFile>(sourcesFile(dataDir), { uploads: [], byTicker: {} });
  return { uploads: s.uploads ?? [], byTicker: s.byTicker ?? {} };
}

export function listTables(dataDir: string): string[] {
  const dir = tablesDir(dataDir);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort();
}

export function readTable(dataDir: string, ticker: string): PeriodTable | null {
  const t = readJSON<PeriodTable | null>(path.join(tablesDir(dataDir), `${ticker}.json`), null);
  return t && t.periods && t.values ? t : null;
}

export function writeTable(dataDir: string, table: PeriodTable): void {
  writeJSON(path.join(tablesDir(dataDir), `${table.ticker}.json`), table);
}

// ── fiscal calendar ──
function monthEnd(y: number, m: number): string {
  const d = new Date(Date.UTC(y, m, 0)); // day 0 of next month = last day of m
  return d.toISOString().slice(0, 10);
}

/** Calendar end of fiscal quarter `fq` (null = full year) of fiscal year `fy` for a FYE month. */
export function fiscalToEnd(fy: number, fq: number | null, fyeMonth: number): string {
  if (fq == null) return monthEnd(fy, fyeMonth);
  let m = fyeMonth - 3 * (4 - fq), y = fy;
  if (m <= 0) { m += 12; y -= 1; }
  return monthEnd(y, m);
}

/** Re-date every period of a table for a new fiscal-year-end month (user override). */
export function applyFyeOverride(table: PeriodTable, fyeMonth: number): PeriodTable {
  const out: PeriodTable = { ...table, fiscalYearEndMonth: fyeMonth, fyeSource: "override", periods: { Q: [], FY: [] } };
  for (const cad of ["Q", "FY"] as Cadence[]) {
    out.periods[cad] = table.periods[cad].map((p) => ({ ...p, end: fiscalToEnd(p.fiscalYear, p.fiscalQuarter, fyeMonth) }));
  }
  return out;
}

// ── merge ──
/** Merge `incoming` into `existing` by period end: incoming values win on the
 *  same period, new periods and metrics are added, nothing is removed. */
export function mergeTables(existing: PeriodTable, incoming: PeriodTable): PeriodTable {
  const out: PeriodTable = {
    ...existing,
    sheet: incoming.sheet,
    fiscalYearEndMonth: incoming.fiscalYearEndMonth,
    fyeSource: incoming.fyeSource,
    periods: { Q: [], FY: [] },
    values: {},
    metricMeta: { ...existing.metricMeta, ...incoming.metricMeta },
    order: [...existing.order, ...incoming.order.filter((m) => !existing.order.includes(m))],
  };
  for (const cad of ["Q", "FY"] as Cadence[]) {
    const byEnd = new Map<string, Period>();
    for (const p of existing.periods[cad]) byEnd.set(p.end, p);
    for (const p of incoming.periods[cad]) byEnd.set(p.end, p);
    const periods = [...byEnd.values()].sort((a, b) => a.end.localeCompare(b.end));
    out.periods[cad] = periods;
    const exIdx = new Map(existing.periods[cad].map((p, i) => [p.end, i]));
    const inIdx = new Map(incoming.periods[cad].map((p, i) => [p.end, i]));
    for (const metric of out.order) {
      const ex = existing.values[metric]?.[cad], inc = incoming.values[metric]?.[cad];
      if (!ex && !inc) continue;
      if (!out.values[metric]) out.values[metric] = { Q: [], FY: [] };
      out.values[metric][cad] = periods.map((p) => {
        const i = inIdx.get(p.end);
        if (inc && i !== undefined && inc[i] != null) return inc[i];
        const e = exIdx.get(p.end);
        return ex && e !== undefined ? ex[e] ?? null : null;
      });
    }
  }
  // a metric present only in one side still needs both cadence arrays
  for (const metric of out.order) {
    if (!out.values[metric]) continue;
    for (const cad of ["Q", "FY"] as Cadence[]) {
      if (!out.values[metric][cad]) out.values[metric][cad] = out.periods[cad].map(() => null);
    }
  }
  return out;
}

/** Rebuild the catalog's per-metric ticker counts and category tree from the stored tables. */
export function recountCatalog(dataDir: string, catalog: Catalog): Catalog {
  const counts = new Map<string, number>();
  for (const t of listTables(dataDir)) {
    const table = readTable(dataDir, t);
    if (!table) continue;
    for (const [metric, byCad] of Object.entries(table.values)) {
      for (const cad of ["Q", "FY"] as Cadence[]) {
        if (byCad[cad]?.some((v) => v != null)) {
          const name = `${metric} (${cad})`;
          counts.set(name, (counts.get(name) ?? 0) + 1);
        }
      }
    }
  }
  const metrics: Record<string, CatalogEntry> = {};
  for (const [name, e] of Object.entries(catalog.metrics)) {
    const n = counts.get(name) ?? 0;
    if (n > 0) metrics[name] = { ...e, tickers: n };
  }
  const cats = new Map<string, { name: string; order: number; subcategories: string[] }>();
  for (const e of Object.values(metrics).sort((a, b) => a.order - b.order)) {
    if (!cats.has(e.category)) cats.set(e.category, { name: e.category, order: cats.size, subcategories: [] });
    const c = cats.get(e.category)!;
    if (e.subcategory && !c.subcategories.includes(e.subcategory)) c.subcategories.push(e.subcategory);
  }
  return { version: 1, updatedAt: new Date().toISOString(), metrics, categories: [...cats.values()] };
}

export interface ApplyOptions {
  mergeMode: "merge" | "replace";
  workbook: string;
  fileSize: number;
  fyeOverrides?: Record<string, number>;
}

export interface ApplyResult {
  tickers: string[];
  metrics: number;
  mergeMode: "merge" | "replace";
  overridden: string[];
}

/**
 * Bring a parser output directory (fundamentals/<T>.json + metric-catalog.json)
 * into the mode folder. Caller holds the data-write lock.
 */
export function applyParsedFundamentals(dataDir: string, parsedDir: string, opts: ApplyOptions): ApplyResult {
  const parsedTables = tablesDir(parsedDir);
  const incomingCatalog = readJSON<Catalog>(catalogFile(parsedDir), EMPTY_CATALOG);
  const names = fs.existsSync(parsedTables) ? fs.readdirSync(parsedTables).filter((f) => f.endsWith(".json")) : [];
  if (names.length === 0) throw new Error("the parsed workbook holds no company sheets");

  if (opts.mergeMode === "replace") {
    fs.rmSync(tablesDir(dataDir), { recursive: true, force: true });
  }
  fs.mkdirSync(tablesDir(dataDir), { recursive: true });

  const overridden: string[] = [];
  const tickers: string[] = [];
  for (const f of names) {
    let incoming = readJSON<PeriodTable | null>(path.join(parsedTables, f), null);
    if (!incoming?.ticker) continue;
    const ov = opts.fyeOverrides?.[incoming.ticker];
    if (ov && ov >= 1 && ov <= 12 && ov !== incoming.fiscalYearEndMonth) {
      incoming = applyFyeOverride(incoming, ov);
      overridden.push(incoming.ticker);
    } else if (ov && ov === incoming.fiscalYearEndMonth && incoming.fyeSource !== "cell") {
      incoming = { ...incoming, fyeSource: "override" };
    }
    const existing = opts.mergeMode === "merge" ? readTable(dataDir, incoming.ticker) : null;
    // A table whose FYE was overridden before keeps that override on a merge
    // unless the new sheet states the month explicitly.
    if (existing && existing.fyeSource === "override" && incoming.fyeSource !== "cell" && !ov
        && existing.fiscalYearEndMonth !== incoming.fiscalYearEndMonth) {
      incoming = applyFyeOverride(incoming, existing.fiscalYearEndMonth);
    }
    writeTable(dataDir, existing ? mergeTables(existing, incoming) : incoming);
    tickers.push(incoming.ticker);
  }

  const prev = opts.mergeMode === "merge" ? readCatalog(dataDir) : EMPTY_CATALOG;
  const merged: Catalog = { ...prev, metrics: { ...prev.metrics } };
  // incoming entries win (category / unit / source from the newest workbook);
  // their order continues after the existing ones so sheet order survives.
  const maxOrder = Object.values(prev.metrics).reduce((m, e) => Math.max(m, e.order), -1);
  for (const [name, e] of Object.entries(incomingCatalog.metrics ?? {})) {
    const old = merged.metrics[name];
    merged.metrics[name] = { ...e, order: old ? old.order : maxOrder + 1 + e.order };
  }
  const catalog = recountCatalog(dataDir, merged);
  writeJSON(catalogFile(dataDir), catalog, true);

  const sources = opts.mergeMode === "replace" ? { uploads: [], byTicker: {} } : readSources(dataDir);
  const ts = new Date().toISOString();
  const tables = tickers.map((t) => readTable(dataDir, t)!).filter(Boolean);
  const allPeriods = tables.flatMap((t) => [...t.periods.Q, ...t.periods.FY]).sort((a, b) => a.end.localeCompare(b.end));
  sources.uploads.unshift({
    workbook: opts.workbook, uploadedAt: ts, mergeMode: opts.mergeMode, fileSize: opts.fileSize,
    tickers, metrics: Object.keys(incomingCatalog.metrics ?? {}).length,
    firstPeriod: allPeriods[0]?.label ?? null, lastPeriod: allPeriods[allPeriods.length - 1]?.label ?? null,
  });
  sources.uploads = sources.uploads.slice(0, 20);
  for (const t of tickers) sources.byTicker[t] = { workbook: opts.workbook, uploadedAt: ts };
  writeJSON(sourcesFile(dataDir), sources, true);

  return { tickers, metrics: Object.keys(catalog.metrics).length, mergeMode: opts.mergeMode, overridden };
}

/**
 * One-time move of per-mode stores (the first build kept them under
 * data/modes/<mode>/) into the shared folder: tables merged by ticker,
 * catalogs merged (first mode wins per metric), upload logs concatenated.
 * The per-mode projection manifests stay where they are. Returns the modes
 * that had something to move.
 */
export function migrateModeFundamentalsToShared(sharedDir: string, modeDirs: string[]): string[] {
  const moved: string[] = [];
  for (const dir of modeDirs) {
    if (dir === sharedDir || !fs.existsSync(tablesDir(dir))) continue;
    for (const t of listTables(dir)) {
      const incoming = readTable(dir, t);
      if (!incoming) continue;
      const existing = readTable(sharedDir, t);
      writeTable(sharedDir, existing ? mergeTables(existing, incoming) : incoming);
    }
    const prev = readCatalog(sharedDir);
    const inc = readJSON<Catalog>(catalogFile(dir), EMPTY_CATALOG);
    const merged: Catalog = { ...prev, metrics: { ...prev.metrics } };
    const maxOrder = Object.values(prev.metrics).reduce((m, e) => Math.max(m, e.order), -1);
    for (const [name, e] of Object.entries(inc.metrics ?? {})) if (!merged.metrics[name]) merged.metrics[name] = { ...e, order: maxOrder + 1 + e.order };
    writeJSON(catalogFile(sharedDir), recountCatalog(sharedDir, merged), true);
    const s = readSources(sharedDir), si = readSources(dir);
    s.uploads = [...si.uploads, ...s.uploads].slice(0, 20);
    s.byTicker = { ...si.byTicker, ...s.byTicker };
    writeJSON(sourcesFile(sharedDir), s, true);
    fs.rmSync(tablesDir(dir), { recursive: true, force: true });
    for (const f of [catalogFile(dir), sourcesFile(dir)]) { try { fs.unlinkSync(f); } catch { /* absent */ } }
    moved.push(dir);
  }
  return moved;
}

/** Remove every stored fundamental (tables, catalog, upload log). Caller holds the lock. */
export function wipeFundamentals(dataDir: string): void {
  fs.rmSync(tablesDir(dataDir), { recursive: true, force: true });
  for (const f of [catalogFile(dataDir), sourcesFile(dataDir)]) {
    try { fs.unlinkSync(f); } catch { /* absent */ }
  }
}

export interface FundamentalsStatus {
  tickers: number;
  metrics: number;
  categories: number;
  firstPeriod: string | null;
  lastPeriod: string | null;
  lastUpload: UploadRecord | null;
  fiscalYearEnds: Record<string, { month: number; source: string }>;
}

export function fundamentalsStatus(dataDir: string): FundamentalsStatus {
  const catalog = readCatalog(dataDir);
  const sources = readSources(dataDir);
  const fye: FundamentalsStatus["fiscalYearEnds"] = {};
  let first: string | null = null, last: string | null = null;
  const names = listTables(dataDir);
  for (const t of names) {
    const table = readTable(dataDir, t);
    if (!table) continue;
    fye[t] = { month: table.fiscalYearEndMonth, source: table.fyeSource };
    for (const p of [...table.periods.Q, ...table.periods.FY]) {
      if (!first || p.end < first) first = p.end;
      if (!last || p.end > last) last = p.end;
    }
  }
  return {
    tickers: names.length, metrics: Object.keys(catalog.metrics).length, categories: catalog.categories.length,
    firstPeriod: first, lastPeriod: last, lastUpload: sources.uploads[0] ?? null, fiscalYearEnds: fye,
  };
}
