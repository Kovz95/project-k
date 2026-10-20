/**
 * Fundamentals upload + read routes (docs/fundamentals-parser-plan.md).
 *
 *   POST   /api/data/fundamentals/preview   multipart workbook → parse into a temp dir, write nothing
 *   POST   /api/data/fundamentals/apply     { tempPath, mergeMode, fyeOverrides } → store + project into EVERY mode
 *   DELETE /api/data/fundamentals           wipe the store and strip both modes' projections
 *   GET    /api/metric-catalog              the (shared) metric catalog
 *   GET    /api/fundamentals/status         store summary + per-mode projection state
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
import { applyParsedFundamentals, wipeFundamentals, readCatalog, readTable, fundamentalsStatus, migrateModeFundamentalsToShared, ensureCatalogVersion } from "./store";
import { projectFundamentals, readProjectionManifest, type ProjectionStats } from "./project";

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

export function registerFundamentalsRoutes(app: Express, deps: FundamentalsRouteDeps): void {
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

  app.get("/api/fundamentals/:ticker", (req, res) => {
    const table = readTable(sharedDataDir(), String(req.params.ticker).toUpperCase());
    if (!table) return res.status(404).json({ error: `No fundamentals for ${req.params.ticker}` });
    res.json({ shared: true, ...table });
  });
}
