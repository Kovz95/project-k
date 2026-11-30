/**
 * Fundamentals upload + read routes (docs/fundamentals-parser-plan.md).
 *
 *   POST   /api/data/fundamentals/preview   multipart workbook → parse into a temp dir, write nothing
 *   POST   /api/data/fundamentals/apply     { tempPath, mergeMode, fyeOverrides } → store + project into EVERY mode
 *   POST   /api/data/fundamentals/job       { workbookNames, mergeMode, batchTotal } → background job id
 *   POST   /api/data/fundamentals/job/:id/file   multipart workbook (one per call; the job starts when all arrived)
 *   GET    /api/data/fundamentals/job/:id   status, per-workbook results, projection
 *   DELETE /api/data/fundamentals           wipe the store and strip both modes' projections
 *   GET    /api/metric-catalog              the (shared) metric catalog
 *   GET    /api/fundamentals/status         store summary + per-mode projection state
 *   GET    /api/fundamentals/periods        every company's periods + the axis date each print sits on
 *   GET    /api/fundamentals/:ticker        the period table
 *   GET    /api/fundamentals/concepts       vocabulary + every company's concept → row map + overrides
 *   PUT    /api/fundamentals/concepts       { ticker, row, concept: id | null | "auto" } → override, catalog rebuilt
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
import { applyParsedFundamentals, wipeFundamentals, readCatalog, readTable, listTables, fundamentalsStatus, migrateModeFundamentalsToShared, ensureCatalogVersion, writeCatalog, readRevisions, readSources, purgeJunkTables } from "./store";
import { fundamentalsHealth } from "./health";
import { exportFundamentalsWorkbook } from "./exportWorkbook";
import { readConceptOverrides, writeConceptOverride } from "./concepts";
import { CONCEPTS, isConceptId, CONCEPT_VOCABULARY_STAMP } from "@shared/fundamentalConcepts";
import { projectFundamentals, readProjectionManifest, reportedEarningsByTicker, stampedPeriods, type ProjectionStats, type StampedPeriod } from "./project";

export interface FundamentalsRouteDeps {
  /** multer single-file middleware factory (routes.ts safeUploadSingle) */
  uploadSingle: (field: string) => any;
  /** true while a market-data upload job is parsing/writing */
  uploadBusy: () => boolean;
  /** drop server caches built from ticker files (dates cache, scan cache) */
  invalidate: () => void;
}

const UPLOADS_DIR = path.resolve(path.join(process.cwd(), "uploads"));

// ── Background upload jobs (see the /api/data/fundamentals/job routes) ──
export interface FundJobFileResult {
  workbookName: string;
  status: "ok" | "empty" | "error";
  tickers: string[];
  metrics: number;
  warnings: string[];
  error?: string;
  /** fiscal year end used per company (month + where it came from) */
  fye?: Record<string, { month: number; source: string }>;
}
interface FundJob {
  id: string;
  status: "uploading" | "parsing" | "waiting" | "writing" | "complete" | "error";
  mergeMode: "merge" | "replace";
  workbooks: string[];
  batchTotal: number;
  filesReceived: number;
  files: { workbookName: string; path: string; size: number }[];
  current: number;
  currentWorkbook: string | null;
  results: FundJobFileResult[];
  projectionByMode: Record<DataMode, ProjectionStats> | null;
  error: string | null;
  createdAt: number;
}
const fundJobs = new Map<string, FundJob>();
/** true while a fundamentals job is parsing or writing (market uploads wait on the write lock anyway). */
export const fundamentalsJobBusy = (): boolean => [...fundJobs.values()].some((j) => j.status === "parsing" || j.status === "waiting" || j.status === "writing");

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
  // Market-workbook sheet labels an older parser stored as companies
  // ("EARNINGS REPORT DATES"…): drop them and re-project so their series go too.
  try {
    const junk = purgeJunkTables(sharedDataDir());
    if (junk.length) {
      console.log(`[fundamentals] removed non-company tables: ${junk.join(", ")} — re-projecting both modes`);
      withDataWrite("fundamentals junk purge", async () => { await projectAllModes(); deps.invalidate(); })
        .catch((e) => console.warn(`[fundamentals] re-projection failed: ${e?.message ?? e}`));
    }
  } catch (e: any) {
    console.warn(`[fundamentals] junk purge failed: ${e?.message ?? e}`);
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
  // A catalog written before the concept map existed, or with an older concept
  // vocabulary / heuristics (shared/fundamentalConcepts CONCEPT_VOCABULARY_STAMP):
  // rebuild it once so new concepts map the existing uploads without a re-apply
  // (no re-projection needed — concept metrics resolve at read time).
  try {
    const cat0 = listTables(sharedDataDir()).length ? readCatalog(sharedDataDir()) : null;
    if (cat0 && (!cat0.concepts || cat0.conceptVocabulary !== CONCEPT_VOCABULARY_STAMP)) {
      writeCatalog(sharedDataDir());
      deps.invalidate();
      console.log(`[fundamentals] catalog rebuilt with the ${cat0.concepts ? "updated" : "cross-company"} concept map`);
    }
  } catch (e: any) {
    console.warn(`[fundamentals] concept map build failed: ${e?.message ?? e}`);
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

  // ── Background upload job: N workbooks → parse + apply each, project once ──
  // The browser creates the job, posts one file at a time, then polls. The
  // work runs here, so closing Data Management (or navigating) does not stop
  // it; the UploadProvider keeps polling and the nav bar shows progress.
  app.post("/api/data/fundamentals/job", express.json(), (req, res) => {
    cleanOldFundJobs();
    const { workbookNames, mergeMode, batchTotal } = req.body ?? {};
    if (!Array.isArray(workbookNames) || workbookNames.length === 0) return res.status(400).json({ error: "workbookNames required" });
    if (!["merge", "replace"].includes(mergeMode)) return res.status(400).json({ error: "mergeMode must be merge or replace" });
    const id = `fund-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const job: FundJob = {
      id, status: "uploading", mergeMode, workbooks: workbookNames.map(String),
      batchTotal: Number(batchTotal) || workbookNames.length, filesReceived: 0, files: [],
      current: 0, currentWorkbook: null, results: [], projectionByMode: null, error: null, createdAt: Date.now(),
    };
    fundJobs.set(id, job);
    console.log(`[fundamentals job ${id}] created for ${job.batchTotal} workbook(s), mode=${mergeMode}`);
    res.json({ ok: true, jobId: id });
  });

  app.post("/api/data/fundamentals/job/:id/file", deps.uploadSingle("workbook"), (req: any, res) => {
    const job = fundJobs.get(req.params.id);
    if (!job) {
      if (req.file) { try { fs.unlinkSync(req.file.path); } catch { /* ignore */ } }
      return res.status(404).json({ error: "Fundamentals upload job not found (the server may have restarted) — start the upload again." });
    }
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    if (!req.file.size) { try { fs.unlinkSync(req.file.path); } catch { /* ignore */ } return res.status(400).json({ error: `${req.file.originalname} is empty` }); }
    job.files.push({ workbookName: req.file.originalname, path: req.file.path, size: req.file.size });
    job.filesReceived++;
    console.log(`[fundamentals job ${job.id}] received ${job.filesReceived}/${job.batchTotal}: ${req.file.originalname} (${(req.file.size / 1024 / 1024).toFixed(1)} MB)`);
    const allReceived = job.filesReceived >= job.batchTotal;
    res.json({ ok: true, filesReceived: job.filesReceived, batchTotal: job.batchTotal, allReceived });
    if (allReceived) runFundJob(job).catch((e) => { job.status = "error"; job.error = e?.message ?? String(e); });
  });

  app.get("/api/data/fundamentals/job/:id", (req, res) => {
    const job = fundJobs.get(req.params.id);
    if (!job) return res.status(404).json({ error: "Job not found" });
    res.json(fundJobView(job));
  });

  async function runFundJob(job: FundJob): Promise<void> {
    job.status = "parsing";
    let firstApply = true;
    for (let i = 0; i < job.files.length; i++) {
      const f = job.files[i];
      job.current = i + 1;
      job.currentWorkbook = f.workbookName;
      job.status = "parsing";
      const tempDir = path.join(UPLOADS_DIR, `fund-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
      fs.mkdirSync(tempDir, { recursive: true });
      try {
        const parsed = await runFundamentalsParser(f.path, tempDir, getActiveMode(), path.join(modeDataDir(), "events.json"));
        if (!parsed.tickers.length) {
          job.results.push({ workbookName: f.workbookName, status: "empty", tickers: [], metrics: 0, warnings: parsed.warnings ?? [],
            error: `No company sheets found${parsed.skippedSheets?.length ? ` (${parsed.skippedSheets.length} sheet(s) skipped: ${parsed.skippedSheets.slice(0, 3).map((s) => `${s.sheet} — ${s.reason}`).join("; ")})` : ""}.` });
          continue;
        }
        // A market-data upload owns the data folders while it runs — wait for it.
        const t0 = Date.now();
        while (deps.uploadBusy()) {
          job.status = "waiting";
          if (Date.now() - t0 > 20 * 60 * 1000) throw new Error("a market-data upload kept the data busy for 20 minutes");
          await new Promise((r) => setTimeout(r, 2000));
        }
        job.status = "writing";
        const release = await beginDataWrite(`fundamentals job ${job.id} apply ${f.workbookName}`);
        let applied;
        try {
          applied = applyParsedFundamentals(sharedDataDir(), tempDir, {
            mergeMode: firstApply ? job.mergeMode : "merge", workbook: f.workbookName, fileSize: f.size,
          });
        } finally { release(); }
        firstApply = false;
        const fye: Record<string, { month: number; source: string }> = {};
        for (const t of parsed.tickers) fye[t.ticker] = { month: t.fiscalYearEndMonth, source: t.fyeSource };
        job.results.push({ workbookName: f.workbookName, status: "ok", tickers: applied.tickers, metrics: parsed.tickers.reduce((s, t) => s + t.metrics, 0), warnings: parsed.warnings ?? [], fye });
        console.log(`[fundamentals job ${job.id}] applied ${f.workbookName}: ${applied.tickers.join(", ")}`);
      } catch (e: any) {
        const msg = e?.message ?? String(e);
        console.warn(`[fundamentals job ${job.id}] ${f.workbookName} failed: ${msg}`);
        job.results.push({ workbookName: f.workbookName, status: "error", tickers: [], metrics: 0, warnings: [], error: msg });
      } finally {
        try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
        try { fs.unlinkSync(f.path); } catch { /* ignore */ }
      }
    }
    const okCount = job.results.filter((r) => r.status === "ok").length;
    if (okCount) {
      job.status = "writing";
      job.currentWorkbook = null;
      job.projectionByMode = await withDataWrite(`fundamentals job ${job.id} project`, async () => {
        const p = await projectAllModes();
        deps.invalidate();
        return p;
      });
    }
    if (!okCount) {
      job.status = "error";
      job.error = job.results.map((r) => `${r.workbookName}: ${r.error ?? "failed"}`).join("\n");
    } else {
      job.status = "complete";
    }
    job.current = job.files.length;
    console.log(`[fundamentals job ${job.id}] ${job.status}: ${okCount}/${job.files.length} workbook(s) applied`);
  }

  function fundJobView(job: FundJob) {
    const tickers = Array.from(new Set(job.results.flatMap((r) => r.tickers))).sort();
    return {
      id: job.id, status: job.status, mergeMode: job.mergeMode, workbooks: job.workbooks,
      batchTotal: job.batchTotal, filesReceived: job.filesReceived, current: job.current, currentWorkbook: job.currentWorkbook,
      results: job.results, tickers, metrics: job.status === "complete" ? fundamentalsStatus(sharedDataDir()).metrics : null,
      projectionByMode: job.projectionByMode, error: job.error,
    };
  }

  function cleanOldFundJobs() {
    const cutoff = Date.now() - 30 * 60 * 1000;
    for (const [id, j] of fundJobs) if (j.createdAt < cutoff && (j.status === "complete" || j.status === "error")) fundJobs.delete(id);
  }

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
  app.get("/api/fundamentals/periods", async (_req, res) => {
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
      // The checked print list — the same dates the projection stamped with.
      const reportDates = await reportedEarningsByTicker(names, events).catch(() => new Map<string, string[]>());
      const tickers: Record<string, { fiscalYearEndMonth: number; Q: StampedPeriod[]; FY: StampedPeriod[] }> = {};
      for (const t of names) {
        const table = readTable(sharedDataDir(), t);
        if (!table) continue;
        const stamped = stampedPeriods(table, dates, reportDates.get(t) ?? []);
        tickers[t] = { fiscalYearEndMonth: table.fiscalYearEndMonth, Q: stamped.Q, FY: stamped.FY };
      }
      periodsMemo = { key, body: { dataMode: mode, shared: true, tickers } };
    }
    res.json(periodsMemo.body);
  });

  // Cross-company concepts: the vocabulary, every company's concept → row map
  // (with where each mapping came from) and the saved overrides.
  app.get("/api/fundamentals/concepts", (_req, res) => {
    const catalog = readCatalog(sharedDataDir());
    res.json({ shared: true, vocabulary: CONCEPTS, byTicker: catalog.concepts ?? {}, overrides: readConceptOverrides(sharedDataDir()).overrides });
  });
  // Map one row by hand: { ticker, row, concept } where concept is an id (claim
  // it), null (never map this row) or "auto" (drop the override). Rebuilds the
  // catalog; nothing is re-projected.
  app.put("/api/fundamentals/concepts", express.json(), async (req, res) => {
    const ticker = String(req.body?.ticker ?? "").toUpperCase();
    const row = String(req.body?.row ?? "");
    const concept = req.body?.concept;
    if (!ticker || !row) return res.status(400).json({ error: "ticker and row are required" });
    if (!(concept === null || concept === "auto" || isConceptId(concept))) return res.status(400).json({ error: `unknown concept '${concept}'` });
    const table = readTable(sharedDataDir(), ticker);
    if (!table) return res.status(404).json({ error: `No fundamentals for ${ticker}` });
    if (!table.metricMeta[row]) return res.status(404).json({ error: `${ticker} has no row '${row}'` });
    try {
      // No data-write lock: this touches only the overrides file and the
      // catalog (both written atomically via tmp + rename), never the ticker
      // files — and the lock would queue behind every in-flight scan request.
      writeConceptOverride(sharedDataDir(), ticker, row, concept === "auto" ? undefined : concept);
      const catalog = writeCatalog(sharedDataDir());
      deps.invalidate();
      res.json({ ok: true, byTicker: catalog.concepts ?? {}, overrides: readConceptOverrides(sharedDataDir()).overrides });
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? String(e) });
    }
  });

  // Fundamentals health (plan P10, Series Health): per company the last print
  // vs FMP's earnings dates (a quarter reported but not uploaded = "behind"),
  // companies whose last period is more than a quarter old, rows blank in the
  // latest period. Memoized per (store write, day) — the earnings lookups hit
  // the FMP cache.
  let healthMemo: { key: string; body: any } | null = null;
  app.get("/api/fundamentals/health", async (_req, res) => {
    try {
      const key = `${readSources(sharedDataDir()).uploads[0]?.uploadedAt ?? ""}|${new Date().toISOString().slice(0, 10)}`;
      if (!healthMemo || healthMemo.key !== key) healthMemo = { key, body: await fundamentalsHealth(sharedDataDir()) };
      res.json(healthMemo.body);
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? String(e) });
    }
  });

  // Workbook-shaped export so a sheet can be fixed and re-uploaded (plan P10).
  // Registered before /:ticker — a bare param would swallow "DLR.xlsx".
  app.get("/api/fundamentals/:ticker.xlsx", async (req, res) => {
    const ticker = String(req.params.ticker).toUpperCase();
    const table = readTable(sharedDataDir(), ticker);
    if (!table) return res.status(404).json({ error: `No fundamentals for ${ticker}` });
    try {
      const file = await exportFundamentalsWorkbook(table);
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="${ticker}-fundamentals.xlsx"`);
      res.sendFile(file, () => { try { fs.rmSync(path.dirname(file), { recursive: true, force: true }); } catch { /* temp */ } });
    } catch (e: any) {
      res.status(500).json({ error: e?.message ?? String(e) });
    }
  });

  // Revision history: cells a merge overwrote, oldest first.
  app.get("/api/fundamentals/:ticker/revisions", (req, res) => {
    const ticker = String(req.params.ticker).toUpperCase();
    if (!readTable(sharedDataDir(), ticker)) return res.status(404).json({ error: `No fundamentals for ${ticker}` });
    res.json({ ticker, revisions: readRevisions(sharedDataDir(), ticker) });
  });

  app.get("/api/fundamentals/:ticker", (req, res) => {
    const table = readTable(sharedDataDir(), String(req.params.ticker).toUpperCase());
    if (!table) return res.status(404).json({ error: `No fundamentals for ${req.params.ticker}` });
    res.json({ shared: true, ...table });
  });
}
