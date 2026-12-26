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
import { CONCEPT_VOCABULARY_STAMP, type ConceptMap } from "@shared/fundamentalConcepts";
import { buildConceptMap } from "./concepts";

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
  /** the sheet's optional `Concept` column (shared/fundamentalConcepts ids) */
  concept?: string | null;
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

/**
 * Every company has its own metric set (a fundamentals sheet is bespoke per
 * name): the stored series is "<TICKER> · <row> (Q|FY)", so "NOI margin" on
 * DLR and on EQIX are two series with their own category, units and source.
 */
export interface CatalogEntry {
  /** stored base series, "<TICKER> · <row>" (the metric is base + " (Q)" / " (FY)") */
  base: string;
  ticker: string;
  /** the sheet's row name */
  row: string;
  cadence: Cadence;
  kind: "fundamental";
  category: string;
  subcategory: string;
  unit: string;
  unitLabel: string;
  source: string;
  decimals: number;
  /** always 1 — kept for the client's older readers */
  tickers: number;
  order: number;
  /** cross-company concept this row stands for (shared/fundamentalConcepts), when mapped */
  concept?: string;
  conceptSource?: "override" | "sheet" | "auto";
}

export interface Catalog {
  version: 2;
  updatedAt: string;
  metrics: Record<string, CatalogEntry>;
  /** per company, in sheet order */
  categories: { ticker: string; name: string; order: number; subcategories: string[] }[];
  /** per company: concept id → the mapped row (server/fundamentals/concepts.ts) */
  concepts?: ConceptMap;
  /** shared/fundamentalConcepts CONCEPT_VOCABULARY_STAMP the concept map was built with */
  conceptVocabulary?: string;
}

export const CATALOG_VERSION = 2;
export const TICKER_SEP = " · ";
export const seriesBase = (ticker: string, row: string): string => `${ticker}${TICKER_SEP}${row}`;
export const seriesName = (ticker: string, row: string, cadence: Cadence): string => `${seriesBase(ticker, row)} (${cadence})`;
const UNIT_DECIMALS: Record<string, number> = { usd_m: 1, usd: 2, pct: 2, bps: 0, mult: 2, count: 0, shares_m: 1, area: 0, duration: 1, raw: 2 };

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

export const EMPTY_CATALOG: Catalog = { version: 2, updatedAt: "", metrics: {}, categories: [], concepts: {} };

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

/**
 * The catalog is derived entirely from the stored tables: one entry per
 * company × row × cadence (where values exist), in sheet order, with the
 * row's own category / sub-category / unit / source. No merging across
 * companies.
 */
export function buildCatalog(dataDir: string): Catalog {
  const metrics: Record<string, CatalogEntry> = {};
  const categories: Catalog["categories"] = [];
  let order = 0;
  const tables = listTables(dataDir).map((t) => readTable(dataDir, t)).filter((t): t is PeriodTable => !!t);
  // Cross-company concepts: which row of each company is "the" FFO/share, occupancy, …
  const concepts = buildConceptMap(dataDir, tables);
  const conceptOfRow = new Map<string, { id: string; source: "override" | "sheet" | "auto" }>();
  for (const [ticker, m] of Object.entries(concepts)) for (const [id, r] of Object.entries(m)) conceptOfRow.set(`${ticker} ${r.row}`, { id, source: r.source });
  for (const table of tables) {
    const cats = new Map<string, { ticker: string; name: string; order: number; subcategories: string[] }>();
    for (const row of table.order) {
      const meta = table.metricMeta[row];
      const vals = table.values[row];
      if (!meta || !vals) continue;
      const cat = meta.category || "";
      if (!cats.has(cat)) cats.set(cat, { ticker: table.ticker, name: cat, order: categories.length + cats.size, subcategories: [] });
      const c = cats.get(cat)!;
      if (meta.subcategory && !c.subcategories.includes(meta.subcategory)) c.subcategories.push(meta.subcategory);
      for (const cad of ["Q", "FY"] as Cadence[]) {
        if (!vals[cad]?.some((v) => v != null)) continue;
        const c = conceptOfRow.get(`${table.ticker} ${row}`);
        metrics[seriesName(table.ticker, row, cad)] = {
          base: seriesBase(table.ticker, row), ticker: table.ticker, row, cadence: cad, kind: "fundamental",
          category: cat, subcategory: meta.subcategory || "", unit: meta.unit, unitLabel: meta.unitLabel, source: meta.source,
          decimals: UNIT_DECIMALS[meta.unit] ?? 2, tickers: 1, order: order++,
          ...(c ? { concept: c.id, conceptSource: c.source } : {}),
        };
      }
    }
    categories.push(...cats.values());
  }
  return { version: 2, updatedAt: new Date().toISOString(), metrics, categories, concepts, conceptVocabulary: CONCEPT_VOCABULARY_STAMP };
}

/** Rebuild the catalog file from the tables (after any table write). */
export function writeCatalog(dataDir: string): Catalog {
  const c = buildCatalog(dataDir);
  if (listTables(dataDir).length) writeJSON(catalogFile(dataDir), c, true);
  else { try { fs.unlinkSync(catalogFile(dataDir)); } catch { /* absent */ } }
  return c;
}

/** True when the stored catalog predates the per-company namespace (then the
 *  catalog is rebuilt and the caller must re-project every mode). */
export function ensureCatalogVersion(dataDir: string): boolean {
  if (!listTables(dataDir).length) return false;
  const c = readJSON<any>(catalogFile(dataDir), null);
  if (c && c.version === CATALOG_VERSION) return false;
  writeCatalog(dataDir);
  return true;
}

export interface ApplyOptions {
  mergeMode: "merge" | "replace";
  workbook: string;
  fileSize: number;
  fyeOverrides?: Record<string, number>;
}

export interface ApplyResult {
  /** cells whose stored value a merge overwrote (recorded in the revision history) */
  revised?: number;
  tickers: string[];
  metrics: number;
  mergeMode: "merge" | "replace";
  overridden: string[];
}

/**
 * Bring a parser output directory (fundamentals/<T>.json + metric-catalog.json)
 * into the mode folder. Caller holds the data-write lock.
 */
// ── Revision history (plan P10) ─────────────────────────────────────────────
// A merge overwrites a period's value in place; the old value is appended to
// data/fundamentals-history/<T>.jsonl so a restated number stays visible
// (FundamentalsTable "Revisions") and a `fund.restated` signal can exist later.
export interface Revision {
  row: string;
  cadence: Cadence;
  /** period label ("2Q24") and calendar end */
  period: string;
  end: string;
  old: number;
  new: number;
  uploadedAt: string;
  workbook: string;
}
const historyDir = (dataDir: string) => path.join(dataDir, "fundamentals-history");
const historyFile = (dataDir: string, ticker: string) => path.join(historyDir(dataDir), `${ticker.toUpperCase()}.jsonl`);

/** Cells whose stored value changes when `incoming` is merged over `existing` (nulls never count). */
export function diffTables(existing: PeriodTable, merged: PeriodTable): Omit<Revision, "uploadedAt" | "workbook">[] {
  const out: Omit<Revision, "uploadedAt" | "workbook">[] = [];
  for (const cad of ["Q", "FY"] as Cadence[]) {
    const exIdx = new Map(existing.periods[cad].map((p, i) => [p.end, i]));
    merged.periods[cad].forEach((p, i) => {
      for (const row of merged.order) {
        const nv = merged.values[row]?.[cad]?.[i];
        const e = exIdx.get(p.end);
        const ov = e === undefined ? null : existing.values[row]?.[cad]?.[e];
        if (ov == null || nv == null || ov === nv) continue;
        out.push({ row, cadence: cad, period: p.label, end: p.end, old: ov, new: nv });
      }
    });
  }
  return out;
}

export function appendRevisions(dataDir: string, ticker: string, revs: Revision[]): void {
  if (!revs.length) return;
  fs.mkdirSync(historyDir(dataDir), { recursive: true });
  fs.appendFileSync(historyFile(dataDir, ticker), revs.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

/** Every recorded revision of a company, oldest first (empty when none). */
export function readRevisions(dataDir: string, ticker: string): Revision[] {
  const f = historyFile(dataDir, ticker);
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, "utf8").split("\n").filter((l) => l.trim()).map((l) => { try { return JSON.parse(l) as Revision; } catch { return null; } }).filter((r): r is Revision => !!r);
}

export function applyParsedFundamentals(dataDir: string, parsedDir: string, opts: ApplyOptions): ApplyResult {
  const parsedTables = tablesDir(parsedDir);
  const names = fs.existsSync(parsedTables) ? fs.readdirSync(parsedTables).filter((f) => f.endsWith(".json")) : [];
  if (names.length === 0) throw new Error("the parsed workbook holds no company sheets");

  if (opts.mergeMode === "replace") {
    fs.rmSync(tablesDir(dataDir), { recursive: true, force: true });
  }
  fs.mkdirSync(tablesDir(dataDir), { recursive: true });

  const overridden: string[] = [];
  const tickers: string[] = [];
  const ts = new Date().toISOString();
  let revised = 0;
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
    const merged = existing ? mergeTables(existing, incoming) : incoming;
    if (existing) {
      const revs = diffTables(existing, merged).map((r) => ({ ...r, uploadedAt: ts, workbook: opts.workbook }));
      appendRevisions(dataDir, incoming.ticker, revs);
      revised += revs.length;
    }
    writeTable(dataDir, merged);
    tickers.push(incoming.ticker);
  }

  // The catalog is derived from the tables (per company; the newest table of
  // a company carries its category / unit / source).
  const catalog = writeCatalog(dataDir);

  const sources = opts.mergeMode === "replace" ? { uploads: [], byTicker: {} } : readSources(dataDir);
  const tables = tickers.map((t) => readTable(dataDir, t)!).filter(Boolean);
  const allPeriods = tables.flatMap((t) => [...t.periods.Q, ...t.periods.FY]).sort((a, b) => a.end.localeCompare(b.end));
  const uploadedSeries = Object.values(catalog.metrics).filter((e) => tickers.includes(e.ticker)).length;
  sources.uploads.unshift({
    workbook: opts.workbook, uploadedAt: ts, mergeMode: opts.mergeMode, fileSize: opts.fileSize,
    tickers, metrics: uploadedSeries,
    firstPeriod: allPeriods[0]?.label ?? null, lastPeriod: allPeriods[allPeriods.length - 1]?.label ?? null,
  });
  sources.uploads = sources.uploads.slice(0, 20);
  for (const t of tickers) sources.byTicker[t] = { workbook: opts.workbook, uploadedAt: ts };
  writeJSON(sourcesFile(dataDir), sources, true);

  return { tickers, metrics: Object.keys(catalog.metrics).length, mergeMode: opts.mergeMode, overridden, revised };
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
    writeCatalog(sharedDir);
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
  fs.rmSync(historyDir(dataDir), { recursive: true, force: true });
  for (const f of [catalogFile(dataDir), sourcesFile(dataDir)]) {
    try { fs.unlinkSync(f); } catch { /* absent */ }
  }
}

/** A stored table name that can't be a ticker: market-workbook sheet labels
 *  ("EARNINGS REPORT DATES", "EX DIVIDEND DATES") an older parser stored as
 *  companies. Real tickers never contain whitespace. */
export const isJunkTableName = (name: string): boolean => /\s/.test(name) || !name.trim();

/** Remove junk tables (+ their history and upload-log entries) and rebuild the
 *  catalog. Returns the removed names; caller re-projects when non-empty. */
export function purgeJunkTables(dataDir: string): string[] {
  const junk = listTables(dataDir).filter(isJunkTableName);
  if (!junk.length) return [];
  for (const t of junk) {
    try { fs.unlinkSync(path.join(tablesDir(dataDir), `${t}.json`)); } catch { /* absent */ }
    try { fs.unlinkSync(historyFile(dataDir, t)); } catch { /* absent */ }
  }
  const s = readSources(dataDir);
  for (const t of junk) delete s.byTicker[t];
  s.uploads = s.uploads.map((u) => ({ ...u, tickers: (u.tickers ?? []).filter((t) => !isJunkTableName(t)) }));
  writeJSON(sourcesFile(dataDir), s, true);
  writeCatalog(dataDir);
  return junk;
}

export interface FundamentalsStatus {
  tickers: number;
  metrics: number;
  categories: number;
  firstPeriod: string | null;
  lastPeriod: string | null;
  lastUpload: UploadRecord | null;
  /** upload log, newest first (last 20) */
  uploads: UploadRecord[];
  fiscalYearEnds: Record<string, { month: number; source: string }>;
  /** per company: which workbook it came from, when, and what it holds */
  companies: Record<string, { workbook: string; uploadedAt: string; metrics: number; quarters: number; years: number; firstPeriod: string | null; lastPeriod: string | null; fiscalYearEndMonth: number; fyeSource: string }>;
}

export function fundamentalsStatus(dataDir: string): FundamentalsStatus {
  const catalog = readCatalog(dataDir);
  const sources = readSources(dataDir);
  const fye: FundamentalsStatus["fiscalYearEnds"] = {};
  const companies: FundamentalsStatus["companies"] = {};
  let first: string | null = null, last: string | null = null;
  const names = listTables(dataDir);
  for (const t of names) {
    const table = readTable(dataDir, t);
    if (!table) continue;
    fye[t] = { month: table.fiscalYearEndMonth, source: table.fyeSource };
    const all = [...table.periods.Q, ...table.periods.FY].sort((a, b) => a.end.localeCompare(b.end));
    for (const p of all) {
      if (!first || p.end < first) first = p.end;
      if (!last || p.end > last) last = p.end;
    }
    const src = sources.byTicker[t];
    companies[t] = {
      workbook: src?.workbook ?? "?", uploadedAt: src?.uploadedAt ?? "",
      metrics: Object.values(catalog.metrics).filter((e) => e.ticker === t).length,
      quarters: table.periods.Q.length, years: table.periods.FY.length,
      firstPeriod: all[0]?.label ?? null, lastPeriod: all[all.length - 1]?.label ?? null,
      fiscalYearEndMonth: table.fiscalYearEndMonth, fyeSource: table.fyeSource,
    };
  }
  return {
    tickers: names.length, metrics: Object.keys(catalog.metrics).length, categories: catalog.categories.length,
    firstPeriod: first, lastPeriod: last, lastUpload: sources.uploads[0] ?? null, uploads: sources.uploads, fiscalYearEnds: fye, companies,
  };
}
