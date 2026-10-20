/**
 * Fundamentals upload + read routes (docs/fundamentals-parser-plan.md, Phase 2).
 *
 *   POST   /api/data/fundamentals/preview   multipart workbook (+dataMode) → parse into a temp dir, write nothing
 *   POST   /api/data/fundamentals/apply     { tempPath, dataMode, mergeMode, fyeOverrides } → store + project
 *   DELETE /api/data/fundamentals           (?mode=) wipe the mode's fundamentals and their projection
 *   GET    /api/metric-catalog              (?mode=) the mode's metric catalog
 *   GET    /api/fundamentals/status         (?mode=)
 *   GET    /api/fundamentals/:ticker        the period table
 *
 * The upload goes into the chosen mode exactly like a market-data upload: the
 * server switches to that mode right before writing, holds the data-write
 * lock while storing and projecting, and the client reloads on the switch.
 */
import type { Express } from "express";
import express from "express";
import fs from "fs";
import path from "path";
import { beginDataWrite } from "../dataWriteLock";
import { modeDataDir, getActiveMode, setActiveMode, isDataMode, type DataMode } from "../dataMode";
import { runFundamentalsParser } from "./parse";
import { applyParsedFundamentals, wipeFundamentals, readCatalog, readTable, fundamentalsStatus, EMPTY_CATALOG } from "./store";
import { projectFundamentals, readProjectionManifest } from "./project";

export interface FundamentalsRouteDeps {
  /** multer single-file middleware factory (routes.ts safeUploadSingle) */
  uploadSingle: (field: string) => any;
  /** true while a market-data upload job is parsing/writing */
  uploadBusy: () => boolean;
  /** drop server caches built from ticker files (dates cache, scan cache) */
  invalidate: () => void;
}

const UPLOADS_DIR = path.resolve(path.join(process.cwd(), "uploads"));

function modeOf(req: any): DataMode {
  const v = req.body?.dataMode ?? req.query?.mode ?? req.query?.dataMode;
  return isDataMode(v) ? v : getActiveMode();
}

export function registerFundamentalsRoutes(app: Express, deps: FundamentalsRouteDeps): void {
  app.post("/api/data/fundamentals/preview", deps.uploadSingle("workbook"), async (req: any, res) => {
    if (!req.file) return res.status(400).json({ error: "No workbook uploaded" });
    const mode = modeOf(req);
    const tempDir = path.join(UPLOADS_DIR, `fund-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    fs.mkdirSync(tempDir, { recursive: true });
    const sizeMB = (req.file.size / 1024 / 1024).toFixed(1);
    console.log(`[fundamentals] preview ${req.file.originalname} (${sizeMB} MB) → ${mode}`);
    try {
      const result = await runFundamentalsParser(req.file.path, tempDir, mode, path.join(modeDataDir(mode), "events.json"));
      const marketTickers = new Set<string>();
      try {
        for (const t of JSON.parse(fs.readFileSync(path.join(modeDataDir(mode), "tickers.json"), "utf8"))) marketTickers.add(t.ticker);
      } catch { /* empty mode */ }
      res.json({
        ...result,
        dataMode: mode,
        tempPath: tempDir,
        workbookName: req.file.originalname,
        fileSize: req.file.size,
        waitingForMarketData: result.tickers.map((t) => t.ticker).filter((t) => !marketTickers.has(t)),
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
    const mode = modeOf(req);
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
      await setActiveMode(mode);
      const dataDir = modeDataDir(mode);
      const release = await beginDataWrite("fundamentals apply");
      let applied, projection;
      try {
        applied = applyParsedFundamentals(dataDir, resolved, {
          mergeMode, workbook: String(workbookName ?? "fundamentals.xlsx"), fileSize: Number(fileSize) || 0, fyeOverrides: overrides,
        });
        projection = await projectFundamentals(dataDir);
        deps.invalidate();
      } finally {
        release();
      }
      try { fs.rmSync(resolved, { recursive: true, force: true }); } catch { /* ignore */ }
      console.log(`[fundamentals] applied ${applied.tickers.length} tickers (${mergeMode}) into ${mode}`);
      res.json({ ok: true, dataMode: mode, ...applied, projection });
    } catch (e: any) {
      const msg = e?.message ?? String(e);
      if (/no company sheets/.test(msg)) return res.status(400).json({ error: msg });
      console.error("[fundamentals] apply failed:", e);
      res.status(500).json({ error: msg });
    }
  });

  app.delete("/api/data/fundamentals", async (req, res) => {
    const mode = modeOf(req);
    if (deps.uploadBusy()) return res.status(409).json({ error: "A market-data upload is running; try again when it finishes." });
    try {
      const dataDir = modeDataDir(mode);
      const before = fundamentalsStatus(dataDir);
      const release = await beginDataWrite("fundamentals wipe");
      let projection;
      try {
        wipeFundamentals(dataDir);
        projection = await projectFundamentals(dataDir); // strips the projected keys
        deps.invalidate();
      } finally {
        release();
      }
      res.json({ ok: true, dataMode: mode, removedTickers: before.tickers, removedMetrics: before.metrics, projection });
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? String(e) });
    }
  });

  app.get("/api/metric-catalog", (req, res) => {
    const mode = modeOf(req);
    const c = readCatalog(modeDataDir(mode));
    res.json({ dataMode: mode, ...(c === EMPTY_CATALOG ? { ...EMPTY_CATALOG } : c) });
  });

  app.get("/api/fundamentals/status", (req, res) => {
    const mode = modeOf(req);
    const dataDir = modeDataDir(mode);
    const manifest = readProjectionManifest(dataDir);
    const status = fundamentalsStatus(dataDir);
    const marketTickers = new Set<string>();
    try {
      for (const t of JSON.parse(fs.readFileSync(path.join(dataDir, "tickers.json"), "utf8"))) marketTickers.add(t.ticker);
    } catch { /* empty mode */ }
    const waiting = Object.keys(status.fiscalYearEnds).filter((t) => !marketTickers.has(t));
    res.json({ dataMode: mode, ...status, projectedTickers: Object.keys(manifest.keys).length, projectedAt: manifest.updatedAt || null, waitingForMarketData: waiting });
  });

  app.get("/api/fundamentals/:ticker", (req, res) => {
    const mode = modeOf(req);
    const table = readTable(modeDataDir(mode), String(req.params.ticker).toUpperCase());
    if (!table) return res.status(404).json({ error: `No fundamentals for ${req.params.ticker} in ${mode}` });
    res.json({ dataMode: mode, ...table });
  });
}
