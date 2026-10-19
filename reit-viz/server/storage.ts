import {
  workspaces, type Workspace, type InsertWorkspace,
  rankingTemplates, type RankingTemplate, type InsertRankingTemplate,
  chartViewTemplates, type ChartViewTemplate, type InsertChartViewTemplate,
  screenerPresets, type ScreenerPreset, type InsertScreenerPreset,
} from "@shared/schema";
import { drizzle } from "drizzle-orm/better-sqlite3";
import Database from "better-sqlite3";
import { eq, desc, asc } from "drizzle-orm";

// DB path is configurable so the file can live on a persistent volume in
// containers (e.g. DB_PATH=/app/dbdata/data.db). Defaults to the repo-local
// data.db for dev, keeping existing behavior unchanged.
export const sqlite = new Database(process.env.DB_PATH || "data.db");
sqlite.pragma("journal_mode = WAL");

export const db = drizzle(sqlite);

// ── Ensure tables exist ─────────────────────────────────────────────────
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS workspaces (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL,
    folder     TEXT,
    state      TEXT    NOT NULL,
    created_at TEXT    NOT NULL,
    updated_at TEXT    NOT NULL
  );
`);

// Migration: add folder column if missing (existing DBs)
try {
  sqlite.exec(`ALTER TABLE workspaces ADD COLUMN folder TEXT;`);
} catch (_e) {
  // Column already exists — ignore
}
// Data mode a workspace was saved in (docs/data-source-modes-plan.md, Phase 5).
// Rows from before data modes stay NULL = Bloomberg (prod was all-Bloomberg).
try {
  sqlite.exec(`ALTER TABLE workspaces ADD COLUMN data_mode TEXT;`);
} catch (_e) {
  // Column already exists — ignore
}

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS screener_presets (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    label      TEXT    NOT NULL,
    conditions TEXT    NOT NULL,
    created_at TEXT    NOT NULL
  );
`);

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS chart_view_templates (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    label      TEXT    NOT NULL,
    metrics    TEXT    NOT NULL,
    created_at TEXT    NOT NULL
  );
`);

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS ranking_templates (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    label             TEXT    NOT NULL,
    metrics           TEXT    NOT NULL,
    show_revisions    INTEGER NOT NULL DEFAULT 0,
    rev_metric        TEXT,
    metric_weights    TEXT,
    metric_directions TEXT,
    created_at        TEXT    NOT NULL
  );
`);

// Migrate older DBs that pre-date the metric_weights / metric_directions columns.
// The drizzle schema (shared/schema.ts) selects these columns, so their absence
// makes GET /api/ranking-templates throw "no such column" (HTTP 500).
for (const col of ["metric_weights", "metric_directions"]) {
  try {
    sqlite.exec(`ALTER TABLE ranking_templates ADD COLUMN ${col} TEXT;`);
  } catch {
    // column already exists — ignore
  }
}

// Custom charts (persistent blank canvases). Without this the custom_charts
// queries throw "no such table", which the try/catch in the CRUD methods
// swallows — so writes silently no-op (create returns a fake Date.now() id)
// and the list always comes back empty.
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS custom_charts (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL,
    state      TEXT    NOT NULL,
    created_at TEXT    NOT NULL,
    updated_at TEXT    NOT NULL
  );
`);

// Data mode a Charts view / My Chart was saved in (docs/data-source-modes-plan.md).
// Rows from before data modes stay NULL = Bloomberg.
for (const table of ["chart_view_templates", "custom_charts"]) {
  try {
    sqlite.exec(`ALTER TABLE ${table} ADD COLUMN data_mode TEXT;`);
  } catch {
    // column already exists — ignore
  }
}

// MA Optimizer presets (/api/ma-optimizer-presets). The CRUD below wrapped every
// query in try/catch and nothing ever created the table, so POST fabricated a
// Date.now() id and the list always came back empty (same silent-failure class
// as custom_charts above). Rows are shaped like the client's `preset` payload.
// Chart annotations (ChartArea/ChartPane). The table was never created, so
// createAnnotation silently returned a fabricated row and the list was always
// empty — same silent-failure class as ma_optimizer_presets below.
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS annotations (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    ticker     TEXT    NOT NULL,
    date       TEXT    NOT NULL,
    text       TEXT    NOT NULL,
    color      TEXT    NOT NULL DEFAULT '#f59e0b',
    created_at TEXT    NOT NULL,
    updated_at TEXT    NOT NULL
  );
  CREATE INDEX IF NOT EXISTS annotations_ticker_idx ON annotations(ticker);
`);

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS ma_optimizer_presets (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    label      TEXT    NOT NULL,
    config     TEXT    NOT NULL,
    created_at TEXT    NOT NULL
  );
`);

// Generic key/value preference store — server-side home for client template
// stores (pair templates, screener saved screens, disloc presets, indicator
// sets, ...) so they are shared across browsers/computers instead of living
// in per-browser localStorage. Values are opaque JSON strings.
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS prefs (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

export interface IStorage {
  listWorkspaces(): Omit<Workspace, "state">[];
  getWorkspace(id: number): Workspace | undefined;
  createWorkspace(ws: InsertWorkspace): Workspace;
  updateWorkspace(id: number, ws: Partial<InsertWorkspace>): Workspace | undefined;
  deleteWorkspace(id: number): boolean;

  listRankingTemplates(): RankingTemplate[];
  createRankingTemplate(t: InsertRankingTemplate): RankingTemplate;
  deleteRankingTemplate(id: number): boolean;

  listChartViewTemplates(): ChartViewTemplate[];
  createChartViewTemplate(t: InsertChartViewTemplate): ChartViewTemplate;
  deleteChartViewTemplate(id: number): boolean;

  listScreenerPresets(): ScreenerPreset[];
  createScreenerPreset(p: InsertScreenerPreset): ScreenerPreset;
  deleteScreenerPreset(id: number): boolean;

  listMAOptimizerPresets(): any[];
  createMAOptimizerPreset(preset: any): any;
  deleteMAOptimizerPreset(id: number): boolean;

  listCustomCharts(): any[];
  getCustomChart(id: number): any | undefined;
  createCustomChart(chart: any): any;
  updateCustomChart(id: number, updates: any): any | undefined;
  deleteCustomChart(id: number): boolean;


  getPref(key: string): string | undefined;
  setPref(key: string, value: string): void;
  deletePref(key: string): boolean;
  listPrefs(): { key: string; updatedAt: string }[];

  listAnnotations(ticker?: string): any[];
  createAnnotation(annotation: any): any;
  updateAnnotation(id: number, updates: any): any | undefined;
  deleteAnnotation(id: number): boolean;
}

export class DatabaseStorage implements IStorage {
  listWorkspaces(): Omit<Workspace, "state">[] {
    // Metadata only: state blobs run to several MB per row (old autosaves), and
    // reading them for a listing blocked the event loop on every menu open.
    return db.select({
      id: workspaces.id, name: workspaces.name, folder: workspaces.folder, dataMode: workspaces.dataMode,
      createdAt: workspaces.createdAt, updatedAt: workspaces.updatedAt,
    }).from(workspaces).orderBy(desc(workspaces.updatedAt)).all();
  }

  getWorkspace(id: number): Workspace | undefined {
    return db.select().from(workspaces).where(eq(workspaces.id, id)).get();
  }

  createWorkspace(ws: InsertWorkspace): Workspace {
    return db.insert(workspaces).values(ws).returning().get();
  }

  updateWorkspace(id: number, ws: Partial<InsertWorkspace>): Workspace | undefined {
    const existing = this.getWorkspace(id);
    if (!existing) return undefined;
    return db
      .update(workspaces)
      .set({ ...ws, updatedAt: new Date().toISOString() })
      .where(eq(workspaces.id, id))
      .returning()
      .get();
  }

  deleteWorkspace(id: number): boolean {
    const result = db.delete(workspaces).where(eq(workspaces.id, id)).run();
    return result.changes > 0;
  }

  // ── Ranking Templates ──
  listRankingTemplates(): RankingTemplate[] {
    return db.select().from(rankingTemplates).orderBy(asc(rankingTemplates.label)).all();
  }

  createRankingTemplate(t: InsertRankingTemplate): RankingTemplate {
    return db.insert(rankingTemplates).values(t).returning().get();
  }

  deleteRankingTemplate(id: number): boolean {
    const result = db.delete(rankingTemplates).where(eq(rankingTemplates.id, id)).run();
    return result.changes > 0;
  }

  // ── Screener Presets ──
  listScreenerPresets(): ScreenerPreset[] {
    return db.select().from(screenerPresets).orderBy(asc(screenerPresets.label)).all();
  }

  createScreenerPreset(p: InsertScreenerPreset): ScreenerPreset {
    return db.insert(screenerPresets).values(p).returning().get();
  }

  deleteScreenerPreset(id: number): boolean {
    const result = db.delete(screenerPresets).where(eq(screenerPresets.id, id)).run();
    return result.changes > 0;
  }

  // ── Chart View Templates ──
  listChartViewTemplates(): ChartViewTemplate[] {
    return db.select().from(chartViewTemplates).orderBy(asc(chartViewTemplates.label)).all();
  }

  createChartViewTemplate(t: InsertChartViewTemplate): ChartViewTemplate {
    return db.insert(chartViewTemplates).values(t).returning().get();
  }

  deleteChartViewTemplate(id: number): boolean {
    const result = db.delete(chartViewTemplates).where(eq(chartViewTemplates.id, id)).run();
    return result.changes > 0;
  }

  // ── MA Optimizer Presets (table created at boot, see above) ──
  listMAOptimizerPresets(): any[] {
    const rows = sqlite.prepare("SELECT * FROM ma_optimizer_presets ORDER BY created_at DESC").all() as any[];
    return rows.map((r) => ({ id: r.id, label: r.label, config: r.config, createdAt: r.created_at }));
  }
  createMAOptimizerPreset(preset: any): any {
    const stmt = sqlite.prepare("INSERT INTO ma_optimizer_presets (label, config, created_at) VALUES (?, ?, ?) RETURNING *");
    const r = stmt.get(preset.label, preset.config, preset.createdAt) as any;
    return { id: r.id, label: r.label, config: r.config, createdAt: r.created_at };
  }
  deleteMAOptimizerPreset(id: number): boolean {
    try {
      const r = sqlite.prepare("DELETE FROM ma_optimizer_presets WHERE id = ?").run(id);
      return r.changes > 0;
    } catch { return false; }
  }

  // ── Custom Charts ──
  listCustomCharts(): any[] {
    try {
      return (sqlite.prepare("SELECT * FROM custom_charts ORDER BY updated_at DESC").all() as any[]);
    } catch { return []; }
  }
  getCustomChart(id: number): any | undefined {
    try {
      return sqlite.prepare("SELECT * FROM custom_charts WHERE id = ?").get(id) ?? undefined;
    } catch { return undefined; }
  }
  createCustomChart(chart: any): any {
    try {
      const stmt = sqlite.prepare("INSERT INTO custom_charts (name, state, created_at, updated_at, data_mode) VALUES (?, ?, ?, ?, ?) RETURNING *");
      return stmt.get(chart.name, chart.state, chart.createdAt, chart.updatedAt, chart.dataMode ?? null) ?? chart;
    } catch { return { ...chart, id: Date.now() }; }
  }
  updateCustomChart(id: number, updates: any): any | undefined {
    try {
      const existing: any = this.getCustomChart(id);
      if (!existing) return undefined;
      const merged = { ...existing, ...updates, updatedAt: new Date().toISOString() };
      if (updates.dataMode !== undefined) merged.data_mode = updates.dataMode;
      sqlite.prepare("UPDATE custom_charts SET name = ?, state = ?, updated_at = ?, data_mode = ? WHERE id = ?").run(merged.name, merged.state, merged.updatedAt, merged.data_mode ?? null, id);
      return merged;
    } catch { return undefined; }
  }
  deleteCustomChart(id: number): boolean {
    try {
      return sqlite.prepare("DELETE FROM custom_charts WHERE id = ?").run(id).changes > 0;
    } catch { return false; }
  }

  // ── Prefs (generic KV) ──
  getPref(key: string): string | undefined {
    try {
      const row = sqlite.prepare("SELECT value FROM prefs WHERE key = ?").get(key) as { value: string } | undefined;
      return row?.value;
    } catch { return undefined; }
  }
  setPref(key: string, value: string): void {
    sqlite
      .prepare("INSERT INTO prefs (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .run(key, value, new Date().toISOString());
  }
  deletePref(key: string): boolean {
    try {
      return sqlite.prepare("DELETE FROM prefs WHERE key = ?").run(key).changes > 0;
    } catch { return false; }
  }
  listPrefs(): { key: string; updatedAt: string }[] {
    try {
      return (sqlite.prepare("SELECT key, updated_at AS updatedAt FROM prefs ORDER BY key").all() as any[]);
    } catch { return []; }
  }

  // ── Annotations ──
  private annotationRow(r: any): any {
    return r ? { id: r.id, ticker: r.ticker, date: r.date, text: r.text, color: r.color, createdAt: r.created_at, updatedAt: r.updated_at } : r;
  }
  listAnnotations(ticker?: string): any[] {
    try {
      const rows = ticker
        ? (sqlite.prepare("SELECT * FROM annotations WHERE ticker = ? ORDER BY created_at DESC").all(ticker) as any[])
        : (sqlite.prepare("SELECT * FROM annotations ORDER BY created_at DESC").all() as any[]);
      return rows.map((r) => this.annotationRow(r));
    } catch { return []; }
  }
  createAnnotation(annotation: any): any {
    const now = new Date().toISOString();
    const info = sqlite
      .prepare("INSERT INTO annotations (ticker, date, text, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(String(annotation.ticker), String(annotation.date), String(annotation.text), String(annotation.color ?? "#f59e0b"), annotation.createdAt ?? now, annotation.updatedAt ?? now);
    return this.annotationRow(sqlite.prepare("SELECT * FROM annotations WHERE id = ?").get(Number(info.lastInsertRowid)));
  }
  updateAnnotation(id: number, updates: any): any | undefined {
    const cur = sqlite.prepare("SELECT * FROM annotations WHERE id = ?").get(id) as any;
    if (!cur) return undefined;
    const next = {
      ticker: updates?.ticker ?? cur.ticker,
      date: updates?.date ?? cur.date,
      text: updates?.text ?? cur.text,
      color: updates?.color ?? cur.color,
    };
    sqlite.prepare("UPDATE annotations SET ticker = ?, date = ?, text = ?, color = ?, updated_at = ? WHERE id = ?")
      .run(String(next.ticker), String(next.date), String(next.text), String(next.color), new Date().toISOString(), id);
    return this.annotationRow(sqlite.prepare("SELECT * FROM annotations WHERE id = ?").get(id));
  }
  deleteAnnotation(id: number): boolean {
    try {
      return sqlite.prepare("DELETE FROM annotations WHERE id = ?").run(id).changes > 0;
    } catch { return false; }
  }
}

export const storage = new DatabaseStorage();

// ── Main-thread stall reports (client freeze flight recorder) ──
// Append-only; the client's watchdog worker POSTs one when the page's main
// thread stops answering (docs/app-freeze-plan.md). Capped to the newest 500.
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS stalls (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    payload    TEXT NOT NULL
  );
`);
const STALLS_KEEP = 500;
export function addStall(payload: string): number {
  const id = Number(sqlite.prepare("INSERT INTO stalls (created_at, payload) VALUES (?, ?)").run(new Date().toISOString(), payload).lastInsertRowid);
  sqlite.prepare("DELETE FROM stalls WHERE id <= ?").run(id - STALLS_KEEP);
  return id;
}
export function listStalls(limit: number): { id: number; createdAt: string; report: unknown }[] {
  const rows = sqlite.prepare("SELECT id, created_at, payload FROM stalls ORDER BY id DESC LIMIT ?").all(limit) as { id: number; created_at: string; payload: string }[];
  return rows.map((r) => {
    let report: unknown = r.payload;
    try { report = JSON.parse(r.payload); } catch { /* keep raw */ }
    return { id: r.id, createdAt: r.created_at, report };
  });
}
export function clearStalls(): number {
  return sqlite.prepare("DELETE FROM stalls").run().changes;
}
