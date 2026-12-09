// Weekly Ranks › Vs models nightly job (docs/weekly-ranks-rebuild-plan.md §9).
//
// Every trading night after the close (and after the price extension adds the day's bar),
// each Weekly Ranks ranking with 5+ names is compared with the Rank Matrix models: the
// client's own model code runs in a worker thread (worker.ts), one ranking per thread, and
// the day's reading (plus rebuilt month-ends) is merged into the nightly store
// `reit-viz:weekly-ranks:model-runs-nightly` (+ "@factset" in FactSet mode). Only this job
// writes that store, and the page only reads it, so the two never overwrite each other.
// Settings: those of the user's last manual run (kept in the page's own store), else each
// model's defaults.
import path from "path";
import fs from "fs";
import { Worker } from "worker_threads";
import type { Express } from "express";
import { storage } from "../storage";
import { getActiveMode, type DataMode } from "../dataMode";
import { priceExtensionSettled } from "../priceExtension";
import { nyClock, isNyseTradingDay } from "@shared/usMarketCalendar";
import { normalizeBlob } from "@/lib/rankingsModel";
import { mergeRuns, normalizeRunsBlob, type ModelRunsBlob, type NightlyStatus } from "@/lib/vsModels";
import type { VsModelsJob, VsModelsJobResult } from "./worker";

const RANKINGS_KEY = "reit-viz:weekly-ranks:rankings";
const RUNS_KEY = "reit-viz:weekly-ranks:model-runs";
const NIGHTLY_KEY = "reit-viz:weekly-ranks:model-runs-nightly";
/** One ranking may take this long before it is failed (the next night tries again). */
const JOB_TIMEOUT_MS = Number(process.env.VS_MODELS_TIMEOUT_MS) || 20 * 60_000;
const WORKER_HEAP_MB = Number(process.env.VS_MODELS_WORKER_HEAP_MB) || 2048;
/** At most this many rankings a night (the most recently edited first). */
const MAX_RANKINGS = 10;
const MIN_NAMES = 5;

const modeKey = (key: string, mode: DataMode) => (mode === "bloomberg" ? key : `${key}@${mode}`);
function readPref(key: string): any { const raw = storage.getPref(key); if (raw === undefined) return null; try { return JSON.parse(raw); } catch { return null; } }

/** dist/vsModelsWorker.mjs in a build, server/vsModels/worker.ts (through tsx) in dev. */
function workerSpec(): string {
  const entryDir = path.dirname(process.argv[1] ?? "");
  for (const dir of [typeof __dirname !== "undefined" ? __dirname : null, entryDir]) {
    const built = dir ? path.join(dir, "vsModelsWorker.mjs") : "";
    if (built && fs.existsSync(built)) return built;
  }
  return path.join(entryDir, "vsModels", "workerDev.mjs");
}

/** One ranking in its own worker thread (a crash, heap cap or timeout fails only that one). */
function runOne(job: VsModelsJob): Promise<VsModelsJobResult> {
  const t0 = Date.now();
  return new Promise((resolve) => {
    const w = new Worker(workerSpec(), {
      resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB },
      workerData: { baseUrl: `http://127.0.0.1:${process.env.PORT || "5000"}`, jobs: [job] },
    });
    let done = false;
    const finish = (r: VsModelsJobResult) => { if (done) return; done = true; clearTimeout(timer); void w.terminate(); resolve(r); };
    const fail = (error: string) => finish({ key: job.key, ok: false, error, ms: Date.now() - t0 });
    const timer = setTimeout(() => fail(`timed out after ${Math.round(JOB_TIMEOUT_MS / 60_000)} min`), JOB_TIMEOUT_MS);
    w.on("message", (m: any) => {
      if (m?.type === "result") finish(m.result);
      else if (m?.type === "fatal") fail(`worker failed: ${m.error}`);
      else if (m?.type === "done") fail("the worker ended without a result");
    });
    w.on("error", (e: any) => fail(`worker crashed: ${e?.code === "ERR_WORKER_OUT_OF_MEMORY" ? `out of memory (${WORKER_HEAP_MB} MB cap)` : e?.message ?? e}`));
    w.on("exit", (code) => fail(`worker exited with ${code}`));
  });
}

const secs = (ms: number) => (ms >= 60_000 ? `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s` : `${(ms / 1000).toFixed(1)}s`);
const state = { running: false, nextScheduledAt: null as string | null, lastSummary: null as string | null, lastFinishedAt: null as string | null };
let current: Promise<string> | null = null;

/** Run every ranking (or just `onlyKey`) now. One run at a time. */
export function runVsModels(reason: string, onlyKey?: string): Promise<string> {
  if (current) return current;
  state.running = true;
  current = (async () => {
    const t0 = Date.now();
    const mode = getActiveMode();
    const today = nyClock().date;
    if (reason === "nightly" && !isNyseTradingDay(today)) return `${today} is not a trading day — nothing run`;
    const blob = normalizeBlob(readPref(RANKINGS_KEY));
    const picked = Object.entries(blob.rankings)
      .filter(([k, r]) => (!onlyKey || k === onlyKey) && r.order.length >= MIN_NAMES)
      .sort((a, b) => String(b[1].updatedAt ?? "").localeCompare(String(a[1].updatedAt ?? "")))
      .slice(0, MAX_RANKINGS);
    if (!picked.length) return onlyKey ? `no ranking ${onlyKey} with ${MIN_NAMES}+ names` : `no ranking with ${MIN_NAMES}+ names`;
    const settings = normalizeRunsBlob(readPref(modeKey(RUNS_KEY, mode))).settings ?? null;
    const perRanking: Record<string, string> = {};
    let ok = 0, failed = 0;
    for (const [key, r] of picked) {
      const res = await runOne({
        key, order: r.order, history: r.history ?? [],
        snapshots: (r.snapshots ?? []).map((s) => ({ id: s.id, name: s.name, date: s.date, order: s.order })),
        today, mode, settings,
      });
      // Re-read and merge after each ranking: progress survives a later crash.
      const nightly: ModelRunsBlob = normalizeRunsBlob(readPref(modeKey(NIGHTLY_KEY, mode)));
      if (res.ok && res.live) {
        nightly.runs[key] = mergeRuns(nightly.runs[key] ?? [], [...(res.rebuilt ?? []), res.live]);
        perRanking[key] = `ok · ${Object.keys(res.live.rows).length} names · ${res.live.cols.length} models${res.failed?.length ? ` (${res.failed.length} failed: ${res.failed.map((f) => f.split(":")[0]).join(", ")})` : ""} · ${secs(res.ms)}`;
        ok++;
      } else {
        perRanking[key] = `error: ${res.error ?? "failed"} — the next night tries again`;
        failed++;
      }
      const status: NightlyStatus = { at: new Date().toISOString(), date: today, summary: `${ok} ranking${ok === 1 ? "" : "s"} run${failed ? ` · ${failed} failed` : ""}`, rankings: { ...(nightly.status?.rankings ?? {}), ...perRanking } };
      storage.setPref(modeKey(NIGHTLY_KEY, mode), JSON.stringify({ ...nightly, status }));
      console.log(`[vs-models] ${key}: ${perRanking[key]}`);
    }
    return `${ok} run${failed ? ` · ${failed} failed` : ""} in ${mode} (${reason}) · ${secs(Date.now() - t0)}`;
  })()
    .catch((e: any) => `run failed: ${e?.message ?? e}`)
    .then((m) => { Object.assign(state, { running: false, lastSummary: m, lastFinishedAt: new Date().toISOString() }); console.log(`[vs-models] ${m}`); return m; })
    .finally(() => { current = null; });
  return current;
}

const msUntil = (hourUtc: number, minute: number) => {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc, minute));
  if (next.getTime() <= now.getTime() + 60_000) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
};

export function registerVsModelsRoutes(app: Express, schedule: boolean): void {
  if (schedule) {
    // 23:15 UTC: after the 22:15 price extension, the 22:35 Setups log and the 22:45 screen
    // alerts. Re-arms even when a run throws.
    const loop = () => {
      const [h, m] = (process.env.VS_MODELS_UTC || "23:15").split(":").map(Number);
      const ms = msUntil(h, m);
      state.nextScheduledAt = new Date(Date.now() + ms).toISOString();
      console.log(`[vs-models] nightly run scheduled for ${state.nextScheduledAt}`);
      setTimeout(async () => {
        // The rankings read the day's prices and multiples: wait for the price extension.
        const t0 = Date.now();
        if (!(await priceExtensionSettled())) console.warn(`[vs-models] the price extension is still running after ${Math.round((Date.now() - t0) / 1000)}s; running on what is there`);
        runVsModels("nightly").catch(() => {}).finally(loop);
      }, ms);
    };
    loop();
  }

  app.get("/api/vs-models/state", (_req, res) => res.json({ ...state, mode: getActiveMode() }));

  // Run now: {} = every ranking (what the nightly does); { key } = that ranking. Returns at once.
  app.post("/api/vs-models/run", (req, res) => {
    const key = typeof req.body?.key === "string" && req.body.key ? req.body.key : undefined;
    if (state.running) return res.json({ started: false, state });
    void runVsModels(key ? "run one now" : "run now", key);
    res.json({ started: true, state });
  });
}
