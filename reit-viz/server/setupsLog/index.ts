// Setups monthly log (docs/pair-setups-log.md): storage, schedule, runner and API.
//
// A log = a saved Pair Rank › Setups universe + settings. Every night after the close the
// runner asks "which of this log's month-ends are complete and not yet logged?"
// (lib/setupsLog dueMonthEnds, NYSE calendar from shared/usMarketCalendar). Normally that is
// the month-end itself, on its own evening — before the next session's close, which is the
// model's entry price. Each due month-end runs the client's Setups engine in a worker thread
// (worker.ts) with asOf = the month-end, and the result is stored once: entries are never
// updated, only deleted with their log. A month-end caught up on a later night is flagged
// late; one forced through the API (POST /run with asOf) is flagged back-filled.
import path from "path";
import fs from "fs";
import { Worker } from "worker_threads";
import type { Express } from "express";
import { sqlite } from "../storage";
import { fetchYahooPrices } from "../yahooPrices";
import { nyClock, nextNyseMonthEnd } from "@shared/usMarketCalendar";
import {
  normalizeSetupsLogSpec, sameSetupsLogSpec, dueMonthEnds, isLateEntry,
  type SetupsLogSpec, type SetupsLogInfo, type SetupsLogEntryMeta, type SetupsLogEntry, type SetupsLogState,
} from "@/lib/setupsLog";
import type { SetupsLogJob, SetupsLogJobResult } from "./worker";

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS setups_logs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL,
    spec        TEXT    NOT NULL,
    created_at  TEXT    NOT NULL,
    start_from  TEXT    NOT NULL,
    active      INTEGER NOT NULL DEFAULT 1,
    last_run_at TEXT,
    last_status TEXT
  );
  CREATE TABLE IF NOT EXISTS setups_log_entries (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    log_id    INTEGER NOT NULL,
    as_of     TEXT    NOT NULL,
    logged_at TEXT    NOT NULL,
    late      INTEGER NOT NULL DEFAULT 0,
    manual    INTEGER NOT NULL DEFAULT 0,
    engine    TEXT    NOT NULL,
    legs      INTEGER NOT NULL,
    ms        INTEGER NOT NULL DEFAULT 0,
    payload   TEXT    NOT NULL,
    UNIQUE (log_id, as_of)
  );
`);

const MARKET = "VNQ";
/** One month-end run may take this long before it is failed (the next night retries it). */
const JOB_TIMEOUT_MS = Number(process.env.SETUPS_LOG_TIMEOUT_MS) || 10 * 60_000;
const WORKER_HEAP_MB = Number(process.env.SETUPS_LOG_WORKER_HEAP_MB) || 2048;
/** A log that missed many month-ends catches up at most this many (the latest) per run. */
const MAX_CATCH_UP = 6;

function safeParse(s: string): any { try { return JSON.parse(s); } catch { return null; } }
const metaCols = "id, log_id, as_of, logged_at, late, manual, engine, legs, ms";
const rowToMeta = (r: any): SetupsLogEntryMeta => ({ id: r.id, asOf: r.as_of, loggedAt: r.logged_at, late: !!r.late, manual: !!r.manual, engine: r.engine, legs: r.legs, ms: r.ms });
function rowToLog(r: any): SetupsLogInfo {
  const entries = (sqlite.prepare(`SELECT ${metaCols} FROM setups_log_entries WHERE log_id = ? ORDER BY as_of`).all(r.id) as any[]).map(rowToMeta);
  return {
    id: r.id, name: r.name, spec: normalizeSetupsLogSpec(safeParse(r.spec)) ?? { legs: [], settings: safeParse(r.spec)?.settings }, createdAt: r.created_at,
    startFrom: r.start_from, active: !!r.active, lastRunAt: r.last_run_at, lastStatus: r.last_status, entries,
  };
}
const listLogs = (): SetupsLogInfo[] => (sqlite.prepare("SELECT * FROM setups_logs ORDER BY id").all() as any[]).map(rowToLog);
const getLog = (id: number): SetupsLogInfo | null => { const r = sqlite.prepare("SELECT * FROM setups_logs WHERE id = ?").get(id); return r ? rowToLog(r) : null; };

/** dist/setupsLogWorker.mjs in a build, server/setupsLog/worker.ts (through tsx) in dev. */
function workerSpec(): string {
  const entryDir = path.dirname(process.argv[1] ?? "");
  for (const dir of [typeof __dirname !== "undefined" ? __dirname : null, entryDir]) {
    const built = dir ? path.join(dir, "setupsLogWorker.mjs") : "";
    if (built && fs.existsSync(built)) return built;
  }
  return path.join(entryDir, "setupsLog", "workerDev.mjs");
}

/** One month-end in its own worker thread (a crash, heap cap or timeout fails only that job). */
function runOne(job: SetupsLogJob): Promise<SetupsLogJobResult> {
  const t0 = Date.now();
  return new Promise((resolve) => {
    const w = new Worker(workerSpec(), {
      resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB },
      workerData: { baseUrl: `http://127.0.0.1:${process.env.PORT || "5000"}`, jobs: [job] },
    });
    let done = false;
    const finish = (r: SetupsLogJobResult) => { if (done) return; done = true; clearTimeout(timer); void w.terminate(); resolve(r); };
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

/** Tail-refresh the Yahoo cache for these names (the bars endpoint reads that cache). */
async function refreshPrices(syms: string[]): Promise<string[]> {
  const failed: string[] = [];
  let next = 0;
  const lane = async () => {
    while (next < syms.length) {
      const s = syms[next++];
      try { await fetchYahooPrices(s, true); } catch { failed.push(s); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, syms.length) }, lane));
  return failed;
}

const secs = (ms: number) => (ms >= 60_000 ? `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s` : `${(ms / 1000).toFixed(1)}s`);
const state = { running: false, nextScheduledAt: null as string | null, lastSummary: null as string | null, lastFinishedAt: null as string | null };
let current: Promise<string> | null = null;
const stateOut = (): SetupsLogState => ({ ...state, nextMonthEnd: nextNyseMonthEnd(nyClock().date) });

/**
 * Log every due month-end of every active log (or, with `force`, that one month-end for that
 * log — a back-fill, flagged and kept out of the record). One run at a time.
 */
export function runSetupsLogs(reason: string, force?: { logId: number; asOf: string }): Promise<string> {
  if (current) return current;
  state.running = true;
  current = (async () => {
    const t0 = Date.now();
    const logs = force ? [getLog(force.logId)].filter((l): l is SetupsLogInfo => !!l) : listLogs().filter((l) => l.active);
    if (!logs.length) return force ? "unknown log" : "no active logs";
    // the trading-day axis: the market proxy's dates, fresh from Yahoo
    await refreshPrices([MARKET]);
    let axis: string[] = [];
    try { axis = (await fetchYahooPrices(MARKET)).dates ?? []; } catch { /* below */ }
    if (!axis.length) return `no ${MARKET} prices — nothing logged`;
    const now = nyClock();
    const jobs: Array<SetupsLogJob & { logId: number; manual: boolean }> = [];
    for (const l of logs) {
      if (!l.spec.legs.length) continue;
      const have = new Set(l.entries.map((e) => e.asOf));
      const due = force
        ? (have.has(force.asOf) ? [] : axis.includes(force.asOf) ? [force.asOf] : [])
        : dueMonthEnds(axis, l.startFrom, have, now).slice(-MAX_CATCH_UP);
      if (force && !due.length) {
        sqlite.prepare("UPDATE setups_logs SET last_run_at = ?, last_status = ? WHERE id = ?").run(new Date().toISOString(), have.has(force.asOf) ? `${force.asOf} is already logged` : `${force.asOf} is not a trading day in the data`, l.id);
      }
      for (const asOf of due) jobs.push({ key: `${l.id}:${asOf}`, logId: l.id, manual: !!force, legs: l.spec.legs, settings: l.spec.settings, asOf });
    }
    if (!jobs.length) {
      const nextMe = nextNyseMonthEnd(now.date);
      if (!force) for (const l of logs) sqlite.prepare("UPDATE setups_logs SET last_run_at = ?, last_status = ? WHERE id = ?").run(new Date().toISOString(), `nothing due · next month-end ${nextMe}`, l.id);
      return `nothing due (${reason}) · next month-end ${nextMe}`;
    }
    const failedRefresh = await refreshPrices([...new Set(jobs.flatMap((j) => j.legs))].filter((s) => s !== MARKET));
    let ok = 0, failed = 0;
    for (const job of jobs) {
      const r = await runOne(job);
      const at = new Date();
      if (r.ok && r.payload) {
        const late = isLateEntry(job.asOf, nyClock(at.getTime()));
        sqlite.prepare(`INSERT OR IGNORE INTO setups_log_entries (log_id, as_of, logged_at, late, manual, engine, legs, ms, payload) VALUES (?,?,?,?,?,?,?,?,?)`)
          .run(job.logId, job.asOf, at.toISOString(), late ? 1 : 0, job.manual ? 1 : 0, r.payload.engine, r.payload.legs.length, r.ms, JSON.stringify(r.payload));
        const left = r.payload.dropped.length + (r.missing?.length ?? 0);
        sqlite.prepare("UPDATE setups_logs SET last_run_at = ?, last_status = ? WHERE id = ?").run(at.toISOString(),
          `logged ${job.asOf}${job.manual ? " (back-filled)" : late ? " (late)" : ""} · ${r.payload.legs.length} names${left ? ` · ${left} left out` : ""} · ${secs(r.ms)}`, job.logId);
        ok++;
        console.log(`[setups-log] log ${job.logId} ${job.asOf} logged${late ? " (late)" : ""} · ${r.payload.legs.length} names · ${secs(r.ms)}`);
      } else {
        failed++;
        sqlite.prepare("UPDATE setups_logs SET last_run_at = ?, last_status = ? WHERE id = ?").run(at.toISOString(), `error logging ${job.asOf}: ${r.error ?? "failed"} — the next night tries again`, job.logId);
        console.warn(`[setups-log] log ${job.logId} ${job.asOf} FAILED: ${r.error}`);
      }
    }
    return `${ok} logged${failed ? ` · ${failed} failed` : ""}${failedRefresh.length ? ` · ${failedRefresh.length} price refreshes failed` : ""} (${reason}) · ${secs(Date.now() - t0)}`;
  })()
    .catch((e: any) => `run failed: ${e?.message ?? e}`)
    .then((m) => { Object.assign(state, { running: false, lastSummary: m, lastFinishedAt: new Date().toISOString() }); console.log(`[setups-log] ${m}`); return m; })
    .finally(() => { current = null; });
  return current;
}

const msUntil = (hourUtc: number, minute: number) => {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc, minute));
  if (next.getTime() <= now.getTime() + 60_000) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
};

export function registerSetupsLogRoutes(app: Express, schedule: boolean): void {
  if (schedule) {
    // Nightly after the close (22:35 UTC = 17:35 New York in winter, 18:35 in summer), before
    // the screen alerts at 22:45. Re-arms even when a run throws.
    const loop = () => {
      const [h, m] = (process.env.SETUPS_LOG_UTC || "22:35").split(":").map(Number);
      const ms = msUntil(h, m);
      state.nextScheduledAt = new Date(Date.now() + ms).toISOString();
      console.log(`[setups-log] nightly check scheduled for ${state.nextScheduledAt}`);
      setTimeout(() => { runSetupsLogs("nightly").catch(() => {}).finally(loop); }, ms);
    };
    loop();
    // Catch up after a restart (a month-end missed while the server was down).
    setTimeout(() => { void runSetupsLogs("boot"); }, 4 * 60_000).unref?.();
  }

  app.get("/api/setups-log", (_req, res) => res.json({ logs: listLogs(), state: stateOut() }));

  app.get("/api/setups-log/:id/entries", (req, res) => {
    const id = Number(req.params.id);
    if (!getLog(id)) return res.status(404).json({ error: "unknown log" });
    const entries: SetupsLogEntry[] = (sqlite.prepare("SELECT * FROM setups_log_entries WHERE log_id = ? ORDER BY as_of").all(id) as any[])
      .map((r) => ({ ...rowToMeta(r), payload: safeParse(r.payload) }));
    res.json({ entries });
  });

  // Start a log: { name?, spec: { legs, settings } }. An active log with the same spec is returned instead.
  app.post("/api/setups-log", (req, res) => {
    const spec: SetupsLogSpec | null = normalizeSetupsLogSpec(req.body?.spec);
    if (!spec) return res.status(400).json({ error: "spec needs 3–300 legs" });
    const same = listLogs().find((l) => l.active && sameSetupsLogSpec(l.spec, spec));
    if (same) return res.json({ log: same, existing: true, state: stateOut() });
    const name = typeof req.body?.name === "string" && req.body.name.trim() ? req.body.name.trim().slice(0, 120) : `Setups log · ${spec.legs.length} names`;
    const info = sqlite.prepare("INSERT INTO setups_logs (name, spec, created_at, start_from, active) VALUES (?,?,?,?,1)")
      .run(name, JSON.stringify(spec), new Date().toISOString(), nyClock().date);
    // Today may itself be a finished month-end: check now rather than wait for tonight.
    void runSetupsLogs("new log");
    res.json({ log: getLog(Number(info.lastInsertRowid)), existing: false, state: stateOut() });
  });

  // { name?, active? } — resuming starts the log again from today (a paused stretch stays empty).
  app.post("/api/setups-log/:id/update", (req, res) => {
    const id = Number(req.params.id), b = req.body ?? {};
    const log = getLog(id);
    if (!log) return res.status(404).json({ error: "unknown log" });
    if (typeof b.name === "string" && b.name.trim()) sqlite.prepare("UPDATE setups_logs SET name = ? WHERE id = ?").run(b.name.trim().slice(0, 120), id);
    if (typeof b.active === "boolean" && b.active !== log.active) {
      if (b.active) sqlite.prepare("UPDATE setups_logs SET active = 1, start_from = ?, last_status = ? WHERE id = ?").run(nyClock().date, `resumed ${nyClock().date}`, id);
      else sqlite.prepare("UPDATE setups_logs SET active = 0, last_status = ? WHERE id = ?").run(`paused ${nyClock().date}`, id);
    }
    res.json({ log: getLog(id), state: stateOut() });
  });

  app.post("/api/setups-log/:id/delete", (req, res) => {
    const id = Number(req.params.id);
    sqlite.transaction(() => {
      sqlite.prepare("DELETE FROM setups_log_entries WHERE log_id = ?").run(id);
      sqlite.prepare("DELETE FROM setups_logs WHERE id = ?").run(id);
    })();
    res.json({ ok: true });
  });

  // Check now: {} = every active log's due month-ends (what the nightly does); { id, asOf } =
  // back-fill that month-end for that log (flagged, kept out of the record). Returns at once.
  app.post("/api/setups-log/run", (req, res) => {
    const b = req.body ?? {};
    if (b.asOf != null) {
      if (!Number.isFinite(Number(b.id)) || typeof b.asOf !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(b.asOf)) return res.status(400).json({ error: "a back-fill needs { id, asOf: YYYY-MM-DD }" });
      if (b.asOf >= nyClock().date) return res.status(400).json({ error: "a back-fill must be a past date" });
    }
    if (state.running) return res.json({ started: false, state: stateOut() });
    void runSetupsLogs(b.asOf ? "back-fill" : "check now", b.asOf ? { logId: Number(b.id), asOf: b.asOf } : undefined);
    res.json({ started: true, state: stateOut() });
  });
}
