/**
 * Fundamentals upload + read routes (docs/fundamentals-parser-plan.md).
 *
 *   POST   /api/data/fundamentals/preview   multipart workbook → parse into a temp dir, write nothing
 *   POST   /api/data/fundamentals/apply     { tempPath, mergeMode, fyeOverrides } → store + project into EVERY mode
 *   DELETE /api/data/fundamentals           wipe the store and strip both modes' projections
 *   GET    /api/metric-catalog              the (shared) metric catalog
 *   GET    /api/fundamentals/status         store summary + per-mode projection state
 *   GET    /api/fundamentals/periods        every company's periods + the axis date each print sits on
 *   GET    /api/fundamentals/:ticker        the period table
 *
 * The store is shared by Bloomberg and FactSet (a fundamentals workbook is
 * vendor-neutral): one upload projects onto both modes' daily axes, and a
 * mode shows the series for every ticker it has market data for. Nothing
 * here switches the active mode.
 */
import type { Express } from "express";
import express from "express";
import fs from "fs";
import path from "path";
import { beginDataWrite, withDataWrite } from "../dataWriteLock";
import { modeDataDir, sharedDataDir, getActiveMode, DATA_MODES, type DataMode } from "../dataMode";
import { runFundamentalsParser } from "./parse";
import { applyParsedFundamentals, wipeFundamentals, readCatalog, readTable, listTables, fundamentalsStatus, migrateModeFundamentalsToShared, ensureCatalogVersion } from "./store";
import { projectFundamentals, readProjectionManifest, stampedPeriods, type ProjectionStats, type StampedPeriod } from "./project";

export interface FundamentalsRouteDeps {
  /** multer single-file middleware factory (routes.ts safeUploadSingle) */
  uploadSingle: (field: string) => any;
  /** true while a market-data upload job is parsing/writing */
  uploadBusy: () => boolean;
  /** drop server caches built from ticker files (dates cache, scan cache) */
  invalidate: () => void;
}

const UPLOADS_DIR = path.resolve(path.join(process.cwd(), "uploads"));

function marketTickers(mode: DataMode): Set<string> {
  const out = new Set<string>();
  try {
    for (const t of JSON.parse(fs.readFileSync(path.join(modeDataDir(mode), "tickers.json"), "utf8"))) out.add(t.ticker);
  } catch { /* empty mode */ }
  return out;
}

/** Re-project the shared tables onto every mode's axis. Caller holds the lock. */
export async function projectAllModes(): Promise<Record<DataMode, ProjectionStats>> {
  const out = {} as Record<DataMode, ProjectionStats>;
  for (const m of DATA_MODES) out[m] = await projectFundamentals(modeDataDir(m), sharedDataDir());
  return out;
}

// ── Fundamentals sheets inside a MARKET-DATA workbook ──
// A Bloomberg / FactSet upload may carry company fundamentals sheets next to
// the market sheets. The market parsers ignore them (not _mktdata / BQL), and
// the fundamentals parser skips the market sheets by name and shape, so the
// same file can be run through both. These helpers let the market upload
// routes parse and merge those sheets once the market data is written.
let invalidateCaches: () => void = () => {};

export interface FundamentalsFound {
  tickers: string[];
  metrics: number;
  warnings: string[];
  parsedDir: string;
}
export interface FundamentalsIngested {
  tickers: string[];
  metrics: number;
  warnings: string[];
  projectionByMode: Record<DataMode, ProjectionStats>;
}

/** Parse any fundamentals sheets of `filePath` into `outDir`; null (and no dir) when there are none. */
export async function parseFundamentalsSheets(filePath: string, outDir: string): Promise<FundamentalsFound | null> {
  fs.mkdirSync(outDir, { recursive: true });
  try {
    const r = await runFundamentalsParser(filePath, outDir, getActiveMode(), path.join(modeDataDir(), "events.json"));
    if (!r.tickers.length) { fs.rmSync(outDir, { recursive: true, force: true }); return null; }
    console.log(`[fundamentals] market workbook also holds fundamentals for ${r.tickers.map((t) => t.ticker).join(", ")}`);
    return { tickers: r.tickers.map((t) => t.ticker), metrics: Object.keys(r.catalog?.metrics ?? {}).length, warnings: r.warnings ?? [], parsedDir: outDir };
  } catch (e: any) {
    console.warn(`[fundamentals] fundamentals pass over the market workbook failed: ${e?.message ?? e}`);
    try { fs.rmSync(outDir, { recursive: true, force: true }); } catch { /* ignore */ }
    return null;
  }
}

/** Merge a parsed directory into the shared store and project both modes
 *  (takes its own write lock — call it after the market write released its). */
export async function applyFundamentalsDir(parsedDir: string, workbook: string, fileSize: number, warnings: string[] = []): Promise<FundamentalsIngested> {
  try {
    return await withDataWrite("fundamentals from market upload", async () => {
      const applied = applyParsedFundamentals(sharedDataDir(), parsedDir, { mergeMode: "merge", workbook, fileSize });
      const projectionByMode = await projectAllModes();
      invalidateCaches();
      return { tickers: applied.tickers, metrics: applied.metrics, warnings, projectionByMode };
    });
  } finally {
    try { fs.rmSync(parsedDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/** applyFundamentalsDir when `parsedDir` exists (a merge-preview stashed it), else null. */
export async function applyFundamentalsDirIfAny(parsedDir: string, workbook: string, fileSize: number): Promise<FundamentalsIngested | null> {
  if (!fs.existsSync(path.join(parsedDir, "fundamentals"))) return null;
  return applyFundamentalsDir(parsedDir, workbook, fileSize);
}

/** Parse + merge the fundamentals sheets of a market workbook; null when it has none. */
export async function ingestFundamentalsFromWorkbook(filePath: string, workbook: string, fileSize: number): Promise<FundamentalsIngested | null> {
  if (!fs.existsSync(filePath)) return null;
  const outDir = path.join(UPLOADS_DIR, `fund-from-market-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const found = await parseFundamentalsSheets(filePath, outDir);
  if (!found) return null;
  try {
    return await applyFundamentalsDir(found.parsedDir, workbook, fileSize, found.warnings);
  } catch (e: any) {
    console.warn(`[fundamentals] could not apply the fundamentals sheets of ${workbook}: ${e?.message ?? e}`);
    return null;
  }
}

export function registerFundamentalsRoutes(app: Express, deps: FundamentalsRouteDeps): void {
  invalidateCaches = deps.invalidate;
  // First boot after the store became shared: move per-mode stores over.
  try {
    const moved = migrateModeFundamentalsToShared(sharedDataDir(), DATA_MODES.map((m) => modeDataDir(m)));
    if (moved.length) console.log(`[fundamentals] moved per-mode stores into data/ (shared): ${moved.map((d) => path.basename(d)).join(", ")}`);
  } catch (e: any) {
    console.warn(`[fundamentals] store migration failed: ${e?.message ?? e}`);
  }
  // First boot after series became per company ("<TICKER> · <row> (Q)"): the
  // catalog is rebuilt from the tables and every mode re-projected (the old
  // unprefixed keys are stripped through the projection manifests).
  try {
    if (ensureCatalogVersion(sharedDataDir())) {
      console.log("[fundamentals] catalog rebuilt per company — re-projecting both modes");
      withDataWrite("fundamentals catalog migration", async () => { await projectAllModes(); deps.invalidate(); })
        .catch((e) => console.warn(`[fundamentals] re-projection failed: ${e?.message ?? e}`));
    }
  } catch (e: any) {
    console.warn(`[fundamentals] catalog migration failed: ${e?.message ?? e}`);
  }

  app.post("/api/data/fundamentals/preview", deps.uploadSingle("workbook"), async (req: any, res) => {
    if (!req.file) return res.status(400).json({ error: "No workbook uploaded" });
    const tempDir = path.join(UPLOADS_DIR, `fund-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    fs.mkdirSync(tempDir, { recursive: true });
    const sizeMB = (req.file.size / 1024 / 1024).toFixed(1);
    console.log(`[fundamentals] preview ${req.file.originalname} (${sizeMB} MB)`);
    try {
      // Earnings dates (FYE inference fallback) from the active mode — either mode's serve the same purpose.
      const result = await runFundamentalsParser(req.file.path, tempDir, getActiveMode(), path.join(modeDataDir(), "events.json"));
      const waiting = {} as Record<DataMode, string[]>;
      for (const m of DATA_MODES) {
        const have = marketTickers(m);
        waiting[m] = result.tickers.map((t) => t.ticker).filter((t) => !have.has(t));
      }
      res.json({
        ...result,
        dataMode: getActiveMode(),
        tempPath: tempDir,
        workbookName: req.file.originalname,
        fileSize: req.file.size,
        waitingForMarketData: waiting[getActiveMode()],
        waitingByMode: waiting,
      });
    } catch (e: any) {
      try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
      res.status(400).json({ error: e?.message ?? String(e) });
    } finally {
      try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
    }
  });

  app.post("/api/data/fundamentals/apply", express.json(), async (req, res) => {
    const { tempPath, mergeMode, fyeOverrides, workbookName, fileSize } = req.body ?? {};
    if (!tempPath || typeof tempPath !== "string") return res.status(400).json({ error: "tempPath required" });
    const resolved = path.resolve(tempPath);
    if (!resolved.startsWith(UPLOADS_DIR) || !fs.existsSync(resolved)) {
      return res.status(400).json({ error: "Invalid or expired preview. Please upload the workbook again." });
    }
    if (!["merge", "replace"].includes(mergeMode)) return res.status(400).json({ error: "mergeMode must be merge or replace" });
    if (deps.uploadBusy()) return res.status(409).json({ error: "A market-data upload is running; apply the fundamentals when it finishes." });
    const overrides: Record<string, number> = {};
    for (const [t, m] of Object.entries(fyeOverrides ?? {})) {
      const n = Number(m);
      if (Number.isInteger(n) && n >= 1 && n <= 12) overrides[String(t).toUpperCase()] = n;
    }
    try {
      const release = await beginDataWrite("fundamentals apply");
      let applied, projection;
      try {
        applied = applyParsedFundamentals(sharedDataDir(), resolved, {
          mergeMode, workbook: String(workbookName ?? "fundamentals.xlsx"), fileSize: Number(fileSize) || 0, fyeOverrides: overrides,
        });
        projection = await projectAllModes();
        deps.invalidate();
      } finally {
        release();
      }
      try { fs.rmSync(resolved, { recursive: true, force: true }); } catch { /* ignore */ }
      console.log(`[fundamentals] applied ${applied.tickers.length} tickers (${mergeMode}); projected into ${DATA_MODES.join(" + ")}`);
      res.json({ ok: true, dataMode: getActiveMode(), ...applied, projection: projection[getActiveMode()], projectionByMode: projection });
    } catch (e: any) {
      const msg = e?.message ?? String(e);
      if (/no company sheets/.test(msg)) return res.status(400).json({ error: msg });
      console.error("[fundamentals] apply failed:", e);
      res.status(500).json({ error: msg });
    }
  });

  app.delete("/api/data/fundamentals", async (_req, res) => {
    if (deps.uploadBusy()) return res.status(409).json({ error: "A market-data upload is running; try again when it finishes." });
    try {
      const before = fundamentalsStatus(sharedDataDir());
      const release = await beginDataWrite("fundamentals wipe");
      let projection;
      try {
        wipeFundamentals(sharedDataDir());
        projection = await projectAllModes(); // strips the projected keys in every mode
        deps.invalidate();
      } finally {
        release();
      }
      res.json({ ok: true, removedTickers: before.tickers, removedMetrics: before.metrics, projection: projection[getActiveMode()], projectionByMode: projection });
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? String(e) });
    }
  });

  app.get("/api/metric-catalog", (_req, res) => {
    res.json({ dataMode: getActiveMode(), shared: true, ...readCatalog(sharedDataDir()) });
  });

  app.get("/api/fundamentals/status", (_req, res) => {
    const status = fundamentalsStatus(sharedDataDir());
    const tables = Object.keys(status.fiscalYearEnds);
    const modes = {} as Record<DataMode, { projectedTickers: number; projectedAt: string | null; waitingForMarketData: string[] }>;
    for (const m of DATA_MODES) {
      const manifest = readProjectionManifest(modeDataDir(m));
      const have = marketTickers(m);
      modes[m] = { projectedTickers: Object.keys(manifest.keys).length, projectedAt: manifest.updatedAt || null, waitingForMarketData: tables.filter((t) => !have.has(t)) };
    }
    const active = getActiveMode();
    res.json({ dataMode: active, shared: true, ...status, ...modes[active], modes });
  });

  // Every company's periods with the axis date each print sits on in the
  // active mode — one request that lets any surface label a projected value
  // ("2Q26") by the date it is stamped on, or as of a date. Memoized per
  // (mode, projection run); the client caches it for the session.
  let periodsMemo: { key: string; body: any } | null = null;
  app.get("/api/fundamentals/periods", (_req, res) => {
    const mode = getActiveMode();
    const dir = modeDataDir(mode);
    const manifest = readProjectionManifest(dir);
    const names = listTables(sharedDataDir());
    const key = `${mode}|${manifest.updatedAt}|${names.join(",")}`;
    if (!periodsMemo || periodsMemo.key !== key) {
      let dates: string[] = [];
      let events: Record<string, { earnings?: string[] }> = {};
      try { dates = JSON.parse(fs.readFileSync(path.join(dir, "dates.json"), "utf8")); } catch { /* empty mode */ }
      try { events = JSON.parse(fs.readFileSync(path.join(dir, "events.json"), "utf8")); } catch { /* none */ }
      const tickers: Record<string, { fiscalYearEndMonth: number; Q: StampedPeriod[]; FY: StampedPeriod[] }> = {};
      for (const t of names) {
        const table = readTable(sharedDataDir(), t);
        if (!table) continue;
        const stamped = stampedPeriods(table, dates, events[t]?.earnings ?? []);
        tickers[t] = { fiscalYearEndMonth: table.fiscalYearEndMonth, Q: stamped.Q, FY: stamped.FY };
      }
      periodsMemo = { key, body: { dataMode: mode, shared: true, tickers } };
    }
    res.json(periodsMemo.body);
  });

  app.get("/api/fundamentals/:ticker", (req, res) => {
    const table = readTable(sharedDataDir(), String(req.params.ticker).toUpperCase());
    if (!table) return res.status(404).json({ error: `No fundamentals for ${req.params.ticker}` });
    res.json({ shared: true, ...table });
  });
}
