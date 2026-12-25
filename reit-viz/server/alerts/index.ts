// Nightly screen alerts (docs/screen-alerts-plan.md): storage, runner,
// schedule and API. The screens themselves run in a worker thread
// (worker.ts) that reuses the client's engines and loaders over HTTP.
//
// Diff rule: a hit is NEW when its key wasn't seen for this alert within
// `cooldownDays` (screen_alert_seen keeps the last time each key appeared), so a
// signal that flickers in and out doesn't re-alert daily. Mode "every" posts
// every hit of every run. New hits land in screen_alert_hits, and each run that
// found any becomes one card in the Stock Alerts Inbox (./inboxPost.ts).
// An alert's first run is a silent baseline (see storeResult).
import path from "path";
import fs from "fs";
import { Worker } from "worker_threads";
import type { Express, Response } from "express";
import { sqlite } from "../storage";
import { onDataWritten } from "../dataWriteLock";
import { modeDataDir, getActiveMode } from "../dataMode";
import { priceExtensionSettled } from "../priceExtension";
import { ALERT_RETENTION_DAYS, DEFAULT_ALERT_COOLDOWN_DAYS, type AlertDefinition, type AlertHit, type AlertInboxHit } from "@shared/alerts";
import type { JobResult } from "./worker";
import { addPostedColumn, createInboxPoster } from "./inboxPost";
import { inboxClient } from "../stockAlerts/channel";
import { TryRuns, tryKey } from "./tryRun";

// Tables are prefixed screen_ — prod already has an unrelated legacy
// "alerts" table (103 rows from an earlier version), which must be left alone.
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS screen_alerts (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    name           TEXT    NOT NULL,
    screen_id      TEXT    NOT NULL,
    route          TEXT    NOT NULL,
    preset_key     TEXT,
    config         TEXT    NOT NULL,
    spec           TEXT    NOT NULL,
    enabled        INTEGER NOT NULL DEFAULT 1,
    mode           TEXT    NOT NULL DEFAULT 'new',
    cooldown_days  INTEGER NOT NULL DEFAULT ${DEFAULT_ALERT_COOLDOWN_DAYS},
    created_at     TEXT    NOT NULL,
    last_run_at    TEXT,
    last_status    TEXT,
    last_hit_count INTEGER
  );
  CREATE TABLE IF NOT EXISTS screen_alert_runs (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    alert_id  INTEGER NOT NULL,
    ran_at    TEXT    NOT NULL,
    data_date TEXT,
    hit_count INTEGER NOT NULL DEFAULT 0,
    new_count INTEGER NOT NULL DEFAULT 0,
    ms        INTEGER NOT NULL DEFAULT 0,
    error     TEXT
  );
  CREATE INDEX IF NOT EXISTS screen_alert_runs_alert_idx ON screen_alert_runs(alert_id, ran_at);
  CREATE TABLE IF NOT EXISTS screen_alert_seen (
    alert_id     INTEGER NOT NULL,
    key          TEXT    NOT NULL,
    last_seen_at TEXT    NOT NULL,
    PRIMARY KEY (alert_id, key)
  );
  CREATE TABLE IF NOT EXISTS screen_alert_hits (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    alert_id  INTEGER NOT NULL,
    run_id    INTEGER NOT NULL,
    key       TEXT    NOT NULL,
    subject   TEXT    NOT NULL,
    label     TEXT    NOT NULL,
    direction INTEGER,
    date      TEXT,
    detail    TEXT,
    run_at    TEXT    NOT NULL,
    read_at   TEXT
  );
  CREATE INDEX IF NOT EXISTS screen_alert_hits_run_idx ON screen_alert_hits(run_at);
  CREATE INDEX IF NOT EXISTS screen_alert_hits_unread_idx ON screen_alert_hits(read_at);
`);
// Data mode an alert was created in (docs/data-source-modes-plan.md, Phase 5):
// it screens that mode's data, so it only runs while that mode is active.
// Alerts from before data modes stay NULL = Bloomberg.
try { sqlite.exec("ALTER TABLE screen_alerts ADD COLUMN data_mode TEXT"); } catch { /* exists */ }
// An alert too big for one night stops on its budget and carries on the next run.
// resume_at = where; a run that stopped there is partial, so an alert stays in its
// silent baseline until one whole pass has finished.
try { sqlite.exec("ALTER TABLE screen_alerts ADD COLUMN resume_at INTEGER"); } catch { /* exists */ }
try { sqlite.exec("ALTER TABLE screen_alert_runs ADD COLUMN partial INTEGER NOT NULL DEFAULT 0"); } catch { /* exists */ }
try { sqlite.exec("ALTER TABLE screen_alert_runs ADD COLUMN note TEXT"); } catch { /* exists */ }
addPostedColumn(sqlite);

const inboxPoster = createInboxPoster({ sqlite, post: (req) => inboxClient.postScreenResult(req, { signal: AbortSignal.timeout(20_000) }) });

const rowToAlert = (r: any): AlertDefinition => ({
  id: r.id, name: r.name, screenId: r.screen_id, route: r.route, presetKey: r.preset_key,
  config: safeParse(r.config), spec: safeParse(r.spec), enabled: !!r.enabled, mode: r.mode === "every" ? "every" : "new",
  dataMode: r.data_mode === "factset" ? "factset" : "bloomberg",
  cooldownDays: r.cooldown_days, createdAt: r.created_at, lastRunAt: r.last_run_at, lastStatus: r.last_status, lastHitCount: r.last_hit_count,
});
function safeParse(s: string): unknown { try { return JSON.parse(s); } catch { return null; } }
const listAlerts = (): AlertDefinition[] => (sqlite.prepare("SELECT * FROM screen_alerts ORDER BY id").all() as any[]).map(rowToAlert);

/** Worker entry next to the server entry: dist/alertsWorker.mjs in a build,
 *  server/alerts/worker.ts (through tsx) in dev. */
function workerSpec(): { file: string; execArgv: string[] } {
  const entryDir = path.dirname(process.argv[1] ?? "");
  // In the cjs build __dirname is dist/ (where alertsWorker.mjs sits); under a
  // process manager argv[1] may not be the bundle, so try both.
  for (const dir of [typeof __dirname !== "undefined" ? __dirname : null, entryDir]) {
    const built = dir ? path.join(dir, "alertsWorker.mjs") : "";
    if (built && fs.existsSync(built)) return { file: built, execArgv: [] };
  }
  // Dev: a bootstrap that registers tsx inside the worker thread (Node would
  // otherwise run worker.ts with its own type stripping — no path aliases).
  return { file: path.join(entryDir, "alerts", "workerDev.mjs"), execArgv: [] };
}

/** One alert may take this long before it is failed and the run moves on. */
const ALERT_TIMEOUT_MS = Number(process.env.ALERT_TIMEOUT_MS) || 10 * 60_000;
/** An alert stops starting new work here and keeps what it has, so a big group ends
 *  with partial hits and a stated reach rather than the hard timeout above. */
const ALERT_BUDGET_MS = Math.min(Number(process.env.ALERT_BUDGET_MS) || ALERT_TIMEOUT_MS * 0.85, ALERT_TIMEOUT_MS * 0.85);
/** Whole-run ceiling (the nightly slot must not run into the next day). */
const RUN_TIMEOUT_MS = 3 * 60 * 60_000;
/** Heap cap per worker: a runaway alert kills its worker, not the server. */
const WORKER_HEAP_MB = Number(process.env.ALERT_WORKER_HEAP_MB) || 2048;
/** Past this heap (MB) after a job, the worker hands the rest to a fresh one. */
const WORKER_RECYCLE_MB = Number(process.env.ALERT_WORKER_RECYCLE_MB) || 1536;

interface RunState { running: boolean; startedAt: string | null; done: number; total: number; current: number | null; lastSummary: string | null; lastFinishedAt: string | null; nextScheduledAt: string | null }
const state: RunState = { running: false, startedAt: null, done: 0, total: 0, current: null, lastSummary: null, lastFinishedAt: null, nextScheduledAt: null };
let current: Promise<string> | null = null;

/** Run the alerts in worker threads, calling onResult as EACH finishes (so a
 *  crash or timeout later in the run loses nothing already done). A job that
 *  exceeds ALERT_TIMEOUT_MS, or whose worker dies (crash / heap cap), is
 *  failed with the reason and a fresh worker continues with the rest.
 *  `quiet` is a try (./tryRun.ts): it starts from the screen's beginning, not where a
 *  budgeted nightly run stopped, and leaves the run state the page shows alone. */
async function runJobs(alerts: AlertDefinition[], onResult: (r: JobResult) => void, quiet = false): Promise<void> {
  const { file, execArgv } = workerSpec();
  const baseUrl = `http://127.0.0.1:${process.env.PORT || "5000"}`;
  const deadline = Date.now() + RUN_TIMEOUT_MS;
  const resumeOf = sqlite.prepare("SELECT resume_at FROM screen_alerts WHERE id = ?");
  let queue = alerts.map((a) => ({ id: a.id, screenId: a.screenId, spec: a.spec, resumeFrom: quiet ? null : (resumeOf.get(a.id) as { resume_at: number | null } | undefined)?.resume_at ?? null }));
  while (queue.length) {
    if (Date.now() > deadline) {
      for (const j of queue) onResult({ id: j.id, ok: false, error: "skipped: the run hit its 3-hour limit", ms: 0 });
      return;
    }
    const finished = new Set<number>();
    let failedMs = 0, recycled = false;
    const failure = await new Promise<{ id: number | null; error: string } | null>((resolve) => {
      const w = new Worker(file, { execArgv, resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB }, workerData: { baseUrl, jobs: queue, recycleMb: WORKER_RECYCLE_MB, budgetMs: ALERT_BUDGET_MS, runDeadline: deadline } });
      let running: number | null = null, startedAt = 0, timer: ReturnType<typeof setTimeout> | null = null, settled = false;
      const settle = (v: { id: number | null; error: string } | null) => {
        if (settled) return; settled = true;
        if (timer) clearTimeout(timer);
        if (running != null) failedMs = Date.now() - startedAt;
        if (!quiet) state.current = null;
        void w.terminate();
        resolve(v);
      };
      w.on("message", (m: any) => {
        if (m?.type === "start") {
          running = m.id; startedAt = Date.now();
          if (!quiet) state.current = m.id;
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => settle({ id: running, error: `timed out after ${ALERT_TIMEOUT_MS >= 60_000 ? `${Math.round(ALERT_TIMEOUT_MS / 60_000)} min` : `${Math.round(ALERT_TIMEOUT_MS / 1000)} s`}` }), ALERT_TIMEOUT_MS);
        } else if (m?.type === "result") {
          if (timer) clearTimeout(timer);
          finished.add(m.result.id); running = null;
          if (!quiet) state.done++;
          onResult(m.result);
        } else if (m?.type === "done") settle(null);
        else if (m?.type === "recycle") { recycled = true; settle(null); }
        else if (m?.type === "fatal") settle({ id: running, error: `worker failed: ${m.error}` });
      });
      w.on("error", (e: any) => settle({ id: running, error: `worker crashed: ${e?.code === "ERR_WORKER_OUT_OF_MEMORY" ? `out of memory (${WORKER_HEAP_MB} MB cap)` : e?.message ?? e}` }));
      w.on("exit", (code) => {
        if (settled) return;
        // A clean exit mid-job = the adapter's promise never settled and nothing
        // was left pending (the event loop drained) — fail that job, go on.
        if (running != null) settle({ id: running, error: code === 0 ? "never finished (no pending work — an unresolved promise)" : `worker exited with ${code}` });
        else settle(code === 0 ? null : { id: null, error: `worker exited with ${code}` });
      });
    });
    queue = queue.filter((j) => !finished.has(j.id));
    if (!failure && recycled) {
      console.log(`[alerts] worker recycled (heap > ${WORKER_RECYCLE_MB} MB) — ${queue.length} alert${queue.length === 1 ? "" : "s"} to go`);
      continue;
    }
    if (!failure) {
      // Clean "done" (or exit) with jobs left would mean the worker skipped them.
      for (const j of queue) onResult({ id: j.id, ok: false, error: "not run (worker ended early)", ms: 0 });
      return;
    }
    if (failure.id != null) {
      onResult({ id: failure.id, ok: false, error: failure.error, ms: failedMs });
      if (!quiet) state.done++;
      queue = queue.filter((j) => j.id !== failure.id);
    } else {
      // Died before starting a job (e.g. failed to load): fail the lot.
      for (const j of queue) onResult({ id: j.id, ok: false, error: failure.error, ms: 0 });
      return;
    }
    console.warn(`[alerts] alert ${failure.id}: ${failure.error} — continuing with ${queue.length} more`);
  }
}

function dataDate(): string | null {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(modeDataDir(), "dates.json"), "utf8"));
    return Array.isArray(d) ? d[d.length - 1] ?? null : null;
  } catch { return null; }
}

const secs = (ms: number) => (ms >= 60_000 ? `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s` : `${(ms / 1000).toFixed(1)}s`);

/** Store one alert's run: diff against screen_alert_seen, post new hits. Returns the new count. */
function storeResult(a: AlertDefinition, r: JobResult, ranAt: string, dd: string | null): number {
  return sqlite.transaction(() => {
    if (!r.ok) {
      sqlite.prepare("INSERT INTO screen_alert_runs (alert_id, ran_at, data_date, ms, error) VALUES (?,?,?,?,?)").run(a.id, ranAt, dd, r.ms, r.error ?? "failed");
      sqlite.prepare("UPDATE screen_alerts SET last_run_at = ?, last_status = ? WHERE id = ?").run(ranAt, `error: ${r.error ?? "failed"}${r.ms ? ` · ${secs(r.ms)}` : ""}`, a.id);
      return 0;
    }
    // One hit per key (an engine can emit duplicates).
    const hits = [...new Map((r.hits ?? []).map((h) => [h.key, h])).values()];
    const cutoff = new Date(Date.parse(ranAt) - a.cooldownDays * 86_400_000).toISOString();
    const seen = sqlite.prepare("SELECT last_seen_at FROM screen_alert_seen WHERE alert_id = ? AND key = ?");
    // First successful run of a "new"-mode alert is a silent baseline: it
    // records what already matches and posts nothing — only later changes
    // reach the inbox (a fresh alert would otherwise dump every current hit).
    const partial = r.resumeAt != null;
    const baseline = a.mode === "new"
      && !sqlite.prepare("SELECT 1 FROM screen_alert_runs WHERE alert_id = ? AND error IS NULL AND partial = 0 LIMIT 1").get(a.id);
    const fresh = baseline ? [] : hits.filter((h) => {
      if (a.mode === "every") return true;
      const s = seen.get(a.id, h.key) as { last_seen_at: string } | undefined;
      return !s || s.last_seen_at < cutoff;
    });
    const run = sqlite.prepare("INSERT INTO screen_alert_runs (alert_id, ran_at, data_date, hit_count, new_count, ms, partial, note) VALUES (?,?,?,?,?,?,?,?)")
      .run(a.id, ranAt, dd, hits.length, fresh.length, r.ms, partial ? 1 : 0, r.note ?? null);
    const ins = sqlite.prepare("INSERT INTO screen_alert_hits (alert_id, run_id, key, subject, label, direction, date, detail, run_at) VALUES (?,?,?,?,?,?,?,?,?)");
    for (const h of fresh) ins.run(a.id, run.lastInsertRowid, h.key, h.subject, h.label, h.direction ?? null, h.date ?? null, h.detail ?? null, ranAt);
    const up = sqlite.prepare("INSERT INTO screen_alert_seen (alert_id, key, last_seen_at) VALUES (?,?,?) ON CONFLICT(alert_id, key) DO UPDATE SET last_seen_at = excluded.last_seen_at");
    for (const h of hits) up.run(a.id, h.key, ranAt);
    const status = (baseline ? `ok · baseline: ${hits.length} current hit${hits.length === 1 ? "" : "s"} recorded — only new ones ${partial ? "once the first pass ends" : "from now on"}` : `ok · ${hits.length} hits, ${fresh.length} new`) + `${r.note ? ` · ${r.note}` : ""} · ${secs(r.ms)}`;
    sqlite.prepare("UPDATE screen_alerts SET last_run_at = ?, last_status = ?, last_hit_count = ?, resume_at = ? WHERE id = ?").run(ranAt, status, hits.length, r.resumeAt ?? null, a.id);
    return fresh.length;
  })();
}

function prune(): void {
  const cutoff = new Date(Date.now() - ALERT_RETENTION_DAYS * 86_400_000).toISOString();
  sqlite.prepare("DELETE FROM screen_alert_hits WHERE run_at < ?").run(cutoff);
  sqlite.prepare("DELETE FROM screen_alert_runs WHERE ran_at < ?").run(cutoff);
  sqlite.prepare("DELETE FROM screen_alert_seen WHERE last_seen_at < ?").run(cutoff);
  sqlite.prepare("DELETE FROM screen_alert_hits WHERE alert_id NOT IN (SELECT id FROM screen_alerts)").run();
}

/** A screen run once with nothing stored (./tryRun.ts): one job through the same workers. A saved screen is read
 *  when the try starts running; a given spec runs under id 0, which no saved screen has. */
type TryJob = { alertId: number } | { screenId: string; spec: unknown };
const tries = new TryRuns<TryJob>(async (job) => {
  const a = "alertId" in job ? listAlerts().find((x) => x.id === job.alertId) : ({ id: 0, screenId: job.screenId, spec: job.spec } as AlertDefinition);
  if (!a) return { ok: false, error: "unknown alert", ms: 0 };
  let out: JobResult | null = null;
  await runJobs([a], (r) => { out = r; }, true);
  const r = out as JobResult | null;
  console.log(`[alerts] try ${a.id ? `#${a.id} ` : ""}${a.screenId} ${r?.ok ? (r.data !== undefined ? "ok (research rows)" : `ok ${r.hits?.length ?? 0} hits`) : `FAILED ${r?.error ?? "no result"}`} · ${((r?.ms ?? 0) / 1000).toFixed(1)}s (nothing stored)`);
  return r ?? { ok: false, error: "the worker gave no result", ms: 0 };
});
/** A given spec may be this long as JSON: a few thousand names with their settings. */
const TRY_SPEC_CHARS = 2_000_000;

/** Run the given alerts (default: every enabled one). One run at a time. */
export function runAlerts(ids?: number[]): Promise<string> {
  if (current) return current;
  const picked = listAlerts().filter((a) => (ids?.length ? ids.includes(a.id) : a.enabled));
  const alerts = picked.filter((a) => a.dataMode === getActiveMode());
  if (!alerts.length) {
    return Promise.resolve(picked.length
      ? `${picked.length === 1 ? "this alert screens" : "these alerts screen"} ${picked[0].dataMode === "factset" ? "FactSet" : "Bloomberg"} data — switch to that mode to run`
      : "no alerts to run");
  }
  Object.assign(state, { running: true, startedAt: new Date().toISOString(), done: 0, total: alerts.length, current: null });
  current = (async () => {
    // A try in progress finishes first: two screens' workers don't run side by side.
    await tries.busy();
    const t0 = Date.now();
    const dd = dataDate();
    let fresh = 0, failed = 0;
    await runJobs(alerts, (r) => {
      const a = alerts.find((x) => x.id === r.id);
      if (!a) return;
      if (!r.ok) failed++;
      console.log(`[alerts] #${a.id} ${a.screenId} ${r.ok ? `ok ${r.hits?.length ?? 0} hits` : `FAILED ${r.error}`} · ${(r.ms / 1000).toFixed(1)}s${r.heapMb != null ? ` · heap ${r.heapMb} MB` : ""}`);
      try {
        const n = storeResult(a, r, new Date().toISOString(), dd);
        fresh += n;
        // As each screen finishes: its card is its own phone notification.
        if (n) void inboxPoster.flush();
      } catch (e: any) { failed++; console.error(`[alerts] storing alert ${a.id} failed: ${e?.message ?? e}`); }
    });
    void inboxPoster.flush(); // and any card an earlier run couldn't post
    prune();
    const msg = `${alerts.length} alert${alerts.length === 1 ? "" : "s"} · ${fresh} new hit${fresh === 1 ? "" : "s"}${failed ? ` · ${failed} failed` : ""} · ${((Date.now() - t0) / 1000).toFixed(1)}s`;
    console.log(`[alerts] ${msg}`);
    return msg;
  })()
    .catch((e: any) => {
      const m = `run failed: ${e?.message ?? e}`;
      console.error(`[alerts] ${m}`);
      // Every alert in the run shows the failure (not a silent "not run yet").
      const at = new Date().toISOString(), st = sqlite.prepare("UPDATE screen_alerts SET last_run_at = ?, last_status = ? WHERE id = ?");
      for (const a of alerts) st.run(at, `error: ${m}`, a.id);
      return m;
    })
    .then((m) => { Object.assign(state, { running: false, lastSummary: m, lastFinishedAt: new Date().toISOString() }); return m; })
    .finally(() => { current = null; });
  return current;
}

/** The nightly and post-upload runs read the day's prices and multiples: wait
 *  for the price extension to finish adding them (docs/live-valuation-plan.md P1). */
async function waitForPrices(why: string): Promise<void> {
  const t0 = Date.now();
  const settled = await priceExtensionSettled();
  const s = Math.round((Date.now() - t0) / 1000);
  if (!settled) console.warn(`[alerts] ${why}: the price extension is still running after ${s}s; running on what is there`);
  else if (s >= 1) console.log(`[alerts] ${why}: waited ${s}s for the price extension`);
}

const msUntil = (hourUtc: number, minute: number) => {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc, minute));
  if (next.getTime() <= now.getTime() + 60_000) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
};

export function registerAlertRoutes(app: Express, schedule: boolean): void {
  if (schedule) {
    // Nightly, after the 22:15 UTC price extension has added the day's bar…
    // Always re-arm, even if a run throws — otherwise one bad night ends the
    // schedule until the next restart.
    const loop = () => {
      const [h, m] = (process.env.ALERTS_NIGHTLY_UTC || "22:45").split(":").map(Number);
      const ms = msUntil(h, m);
      state.nextScheduledAt = new Date(Date.now() + ms).toISOString();
      console.log(`[alerts] nightly run scheduled for ${state.nextScheduledAt}`);
      setTimeout(async () => {
        await waitForPrices("nightly");
        console.log("[alerts] nightly run starting");
        try { console.log(`[alerts] nightly: ${await runAlerts()}`); }
        catch (e: any) { console.error(`[alerts] nightly run failed: ${e?.message ?? e}`); }
        finally { loop(); }
      }, ms);
    };
    loop();
    // Cards left over from before a restart, once the alert app is up too.
    setTimeout(() => void inboxPoster.flush(), 60_000).unref?.();
    // …and after a workbook upload (debounced; the extension re-applies first).
    let t: ReturnType<typeof setTimeout> | null = null;
    onDataWritten((label) => {
      if (label.startsWith("price-extension") || label.startsWith("migration") || label.startsWith("mode switch")) return;
      if (t) clearTimeout(t);
      t = setTimeout(() => { t = null; waitForPrices("post-upload").then(() => runAlerts()).catch((e) => console.error(`[alerts] post-upload run failed: ${e?.message ?? e}`)); }, 5 * 60_000);
    });
  }

  app.get("/api/alerts", (_req, res) => {
    const unread = new Map((sqlite.prepare("SELECT alert_id, COUNT(*) n FROM screen_alert_hits WHERE read_at IS NULL GROUP BY alert_id").all() as any[]).map((r) => [r.alert_id, r.n]));
    res.json({ alerts: listAlerts().map((a) => ({ ...a, unread: unread.get(a.id) ?? 0 })), run: state, inboxWaiting: inboxPoster.waiting() });
  });

  app.post("/api/alerts", (req, res) => {
    const b = req.body ?? {};
    if (typeof b.name !== "string" || !b.name.trim() || typeof b.screenId !== "string" || typeof b.route !== "string" || b.spec == null) {
      return res.status(400).json({ error: "name, screenId, route and spec are required" });
    }
    // A research run (./research.ts) answers rows, not hits: it is tried, never saved as a screen.
    if (b.screenId.startsWith("research-")) return res.status(400).json({ error: "a research run isn't a screen: it can't be saved" });
    const info = sqlite.prepare(`INSERT INTO screen_alerts (name, screen_id, route, preset_key, config, spec, enabled, mode, cooldown_days, created_at, data_mode)
      VALUES (?,?,?,?,?,?,1,?,?,?,?)`).run(
      b.name.trim().slice(0, 120), b.screenId, b.route, typeof b.presetKey === "string" ? b.presetKey : null,
      JSON.stringify(b.config ?? null), JSON.stringify(b.spec), b.mode === "every" ? "every" : "new",
      Number.isFinite(b.cooldownDays) ? Math.max(0, Math.min(60, Math.round(b.cooldownDays))) : DEFAULT_ALERT_COOLDOWN_DAYS,
      new Date().toISOString(), getActiveMode(),
    );
    res.json({ alert: rowToAlert(sqlite.prepare("SELECT * FROM screen_alerts WHERE id = ?").get(info.lastInsertRowid)) });
  });

  app.post("/api/alerts/:id/update", (req, res) => {
    const id = Number(req.params.id), b = req.body ?? {};
    if (!sqlite.prepare("SELECT id FROM screen_alerts WHERE id = ?").get(id)) return res.status(404).json({ error: "unknown alert" });
    if (typeof b.name === "string" && b.name.trim()) sqlite.prepare("UPDATE screen_alerts SET name = ? WHERE id = ?").run(b.name.trim().slice(0, 120), id);
    if (typeof b.enabled === "boolean") sqlite.prepare("UPDATE screen_alerts SET enabled = ? WHERE id = ?").run(b.enabled ? 1 : 0, id);
    if (b.mode === "new" || b.mode === "every") sqlite.prepare("UPDATE screen_alerts SET mode = ? WHERE id = ?").run(b.mode, id);
    if (Number.isFinite(b.cooldownDays)) sqlite.prepare("UPDATE screen_alerts SET cooldown_days = ? WHERE id = ?").run(Math.max(0, Math.min(60, Math.round(b.cooldownDays))), id);
    res.json({ alert: rowToAlert(sqlite.prepare("SELECT * FROM screen_alerts WHERE id = ?").get(id)) });
  });

  app.post("/api/alerts/:id/delete", (req, res) => {
    const id = Number(req.params.id);
    sqlite.transaction(() => {
      for (const t of ["screen_alert_hits", "screen_alert_runs", "screen_alert_seen"]) sqlite.prepare(`DELETE FROM ${t} WHERE alert_id = ?`).run(id);
      sqlite.prepare("DELETE FROM screen_alerts WHERE id = ?").run(id);
    })();
    res.json({ ok: true });
  });

  // Run now: all enabled alerts, or { ids }. Returns at once; poll GET /api/alerts.
  app.post("/api/alerts/run", (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? (req.body.ids as unknown[]).map(Number).filter(Number.isFinite) : undefined;
    if (state.running) return res.json({ started: false, run: state });
    // Alerts only screen their own data mode's data.
    const picked = listAlerts().filter((a) => (ids?.length ? ids.includes(a.id) : a.enabled));
    if (picked.length && picked.every((a) => a.dataMode !== getActiveMode())) {
      const label = picked[0].dataMode === "factset" ? "FactSet" : "Bloomberg";
      return res.json({ started: false, run: state, message: `${picked.length === 1 ? "This alert screens" : "These alerts screen"} ${label} data — switch the app to ${label} mode to run ${picked.length === 1 ? "it" : "them"}.` });
    }
    void runAlerts(ids);
    res.json({ started: true, run: state });
  });

  // Try a screen: its adapter once, answering everything that passes now. Nothing is stored and nothing is posted
  // (./tryRun.ts). A saved screen runs on its saved spec (POST /api/alerts/:id/try); POST /api/alerts/try
  // { screenId, spec } runs a spec that isn't saved, which has to be what that screen's page would save. Either
  // starts the try (or answers the one running, or one finished in the last quarter of an hour on the same data;
  // { fresh: true } runs it again) and returns at once with its key; GET /api/alerts/try/:key reads it.
  const startTry = (res: Response, job: TryJob, fresh: boolean) => {
    const key = tryKey(job);
    // While the screens run, a try already made is still readable, and none is started.
    if (state.running) {
      const have = tries.get(key);
      return have ? res.json({ try: have }) : res.status(409).json({ error: "the screens are running now: try this one when the run has finished" });
    }
    try { res.json({ try: tries.start(key, job, { fresh, dataDate: dataDate() }) }); }
    catch (e: any) { res.status(409).json({ error: e?.message ?? String(e) }); }
  };
  app.post("/api/alerts/try", (req, res) => {
    const b = req.body ?? {};
    if (typeof b.screenId !== "string" || !/^[a-z0-9-]{2,40}$/.test(b.screenId) || !b.spec || typeof b.spec !== "object") return res.status(400).json({ error: "screenId and spec are required" });
    if (JSON.stringify(b.spec).length > TRY_SPEC_CHARS) return res.status(400).json({ error: "the spec is too large" });
    startTry(res, { screenId: b.screenId, spec: b.spec }, b.fresh === true);
  });
  app.post("/api/alerts/:id/try", (req, res) => {
    const a = listAlerts().find((x) => x.id === Number(req.params.id));
    if (!a) return res.status(404).json({ error: "unknown alert" });
    if (a.dataMode !== getActiveMode()) {
      const label = a.dataMode === "factset" ? "FactSet" : "Bloomberg";
      return res.status(409).json({ error: `this screen reads ${label} data: switch the app to ${label} mode to run it` });
    }
    startTry(res, { alertId: a.id }, req.body?.fresh === true);
  });
  app.get("/api/alerts/try/:key", (req, res) => {
    res.json({ try: tries.get(String(req.params.key)) });
  });

  app.get("/api/alerts/runs/:id", (req, res) => {
    res.json({ runs: sqlite.prepare("SELECT * FROM screen_alert_runs WHERE alert_id = ? ORDER BY ran_at DESC LIMIT 60").all(Number(req.params.id)) });
  });

  // Inbox filter, shared by the listing and "mark these read" (so a filter
  // covers every matching hit, not just the loaded page of them).
  const hitWhere = (f: any) => {
    const where: string[] = [], args: unknown[] = [];
    if (f?.alertId) { where.push("h.alert_id = ?"); args.push(Number(f.alertId)); }
    if (f?.runId) { where.push("h.run_id = ?"); args.push(Number(f.runId)); }
    if (f?.unread === "1" || f?.unread === true) where.push("h.read_at IS NULL");
    if (typeof f?.screenId === "string" && f.screenId) { where.push("a.screen_id = ?"); args.push(f.screenId); }
    if (f?.dir === "long") where.push("h.direction = 1");
    else if (f?.dir === "short") where.push("h.direction = -1");
    if (typeof f?.q === "string" && f.q.trim()) { where.push("UPPER(h.subject) LIKE ?"); args.push(`%${f.q.trim().toUpperCase().slice(0, 40)}%`); }
    return { sql: where.length ? `WHERE ${where.join(" AND ")}` : "", args };
  };

  app.get("/api/alerts/hits", (req, res) => {
    const limit = Math.max(1, Math.min(2000, Number(req.query.limit) || 500));
    const w = hitWhere(req.query);
    const from = "FROM screen_alert_hits h JOIN screen_alerts a ON a.id = h.alert_id";
    const total = (sqlite.prepare(`SELECT COUNT(*) n ${from} ${w.sql}`).get(...w.args) as { n: number }).n;
    const rows = sqlite.prepare(`SELECT h.*, a.name AS alert_name, a.screen_id, a.route ${from}
      ${w.sql} ORDER BY h.run_at DESC, h.id ASC LIMIT ?`).all(...w.args, limit) as any[];
    const hits: AlertInboxHit[] = rows.map((r) => ({
      id: r.id, alertId: r.alert_id, alertName: r.alert_name, screenId: r.screen_id, route: r.route, runAt: r.run_at, readAt: r.read_at,
      key: r.key, subject: r.subject, label: r.label, direction: r.direction ?? undefined, date: r.date ?? undefined, detail: r.detail ?? undefined,
    }));
    res.json({ hits, total });
  });


  // Mark read: { ids }, { filter } (the inbox filter) or { all: true } (optionally { alertId }).
  app.post("/api/alerts/hits/read", (req, res) => {
    const now = new Date().toISOString(), b = req.body ?? {};
    if (b.filter && typeof b.filter === "object") {
      const w = hitWhere({ ...b.filter, unread: true });
      sqlite.prepare(`UPDATE screen_alert_hits SET read_at = ? WHERE id IN (SELECT h.id FROM screen_alert_hits h JOIN screen_alerts a ON a.id = h.alert_id ${w.sql})`).run(now, ...w.args);
    } else if (Array.isArray(b.ids)) {
      const st = sqlite.prepare("UPDATE screen_alert_hits SET read_at = ? WHERE id = ? AND read_at IS NULL");
      sqlite.transaction(() => { for (const id of b.ids) st.run(now, Number(id)); })();
    } else if (b.all) {
      if (b.alertId) sqlite.prepare("UPDATE screen_alert_hits SET read_at = ? WHERE alert_id = ? AND read_at IS NULL").run(now, Number(b.alertId));
      else sqlite.prepare("UPDATE screen_alert_hits SET read_at = ? WHERE read_at IS NULL").run(now);
    }
    res.json({ ok: true });
  });
}

export type { AlertHit };
