// Daily Ranks (docs/daily-ranks-plan.md §8): saved setups, the nightly run, storage and API.
//
// A setup = a saved group of stocks + how pairs are judged. Every trading night after the close (and
// after the price extension adds the day's bar) each switched-on setup is run in a worker thread
// with the client's own code (worker.ts → lib/dailyRankRun), one setup at a time, and the day's list
// is stored. Only this job writes lists; pages read them.
//
// History rules: a list is stamped with the date of its closes; changing the group or the judging
// starts a new stretch (setupHash), and older stretches are kept but never mixed in; a list made
// before the next session closed is "live" and is never replaced by a rebuilt one; each data mode
// keeps its own lists. Deleting a setup hides it and keeps its rows.
import path from "path";
import fs from "fs";
import { gunzipSync, gzipSync } from "zlib";
import { Worker } from "worker_threads";
import type { Express } from "express";
import { sqlite } from "../storage";
import { getActiveMode, onDataModeChanged } from "../dataMode";
import { priceExtensionSettled } from "../priceExtension";
import { isNyseTradingDay, isUsListedSymbol, nyClock } from "@shared/usMarketCalendar";
import { normalizeSetupSpec, setupHash, type DailyDetail, type DailyRun, type DailySetupSpec, type Dropped } from "@/lib/dailyRank";
import type { DailyRecord, DailyTest } from "@/lib/dailyRankRecord";
import type { StoredList } from "@/lib/dailyRankRun";
import type { DailyRanksState, DailySetupInfo, DailyLatest } from "@/lib/dailyRanksApi";
import { groupKey, type DailyPlaces, type PlaceList } from "@/lib/dailyPlaces";
import { nextEveningRun } from "./schedule";
import type { DailyWorkerInput, DailyWorkerOutput } from "./worker";

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS daily_rank_setups (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL,
    spec       TEXT    NOT NULL,
    enabled    INTEGER NOT NULL DEFAULT 1,
    created_at TEXT    NOT NULL,
    updated_at TEXT    NOT NULL,
    deleted_at TEXT
  );
  CREATE TABLE IF NOT EXISTS daily_rank_runs (
    setup_id    INTEGER NOT NULL,
    mode        TEXT    NOT NULL,
    hash        TEXT    NOT NULL,
    date        TEXT    NOT NULL,
    kind        TEXT    NOT NULL,
    computed_at TEXT    NOT NULL,
    n           INTEGER NOT NULL,
    payload     BLOB    NOT NULL,
    PRIMARY KEY (setup_id, mode, hash, date)
  );
  CREATE TABLE IF NOT EXISTS daily_rank_state (
    setup_id INTEGER NOT NULL,
    mode     TEXT    NOT NULL,
    hash     TEXT,
    at       TEXT,
    ok       INTEGER,
    status   TEXT,
    ms       INTEGER,
    latest   BLOB,
    test     TEXT,
    record   TEXT,
    PRIMARY KEY (setup_id, mode)
  );
`);

/** One setup may take this long before it is failed (the next night tries again). */
const JOB_TIMEOUT_MS = Number(process.env.DAILY_RANKS_TIMEOUT_MS) || 60 * 60_000;
const WORKER_HEAP_MB = Number(process.env.DAILY_RANKS_WORKER_HEAP_MB) || 2048;
const TEST_EVERY_DAYS = 28;
const MAX_SETUPS = 30;

const zip = (v: unknown) => gzipSync(JSON.stringify(v));
const unzip = (b: Buffer | null | undefined): any => { if (!b) return null; try { return JSON.parse(gunzipSync(b).toString("utf8")); } catch { return null; } };
const parse = (s: string | null | undefined): any => { if (!s) return null; try { return JSON.parse(s); } catch { return null; } };

interface Setup { id: number; name: string; spec: DailySetupSpec; enabled: boolean; createdAt: string; updatedAt: string }
/** What a run leaves besides its list: the names' detail for the newest day only. */
interface LatestExtras { detail: DailyDetail; dropped: Dropped[]; labels: Record<string, string>; kinds: Record<string, string> }

function rowToSetup(r: any): Setup | null {
  const s = normalizeSetupSpec(parse(r.spec));
  return "spec" in s ? { id: r.id, name: r.name, spec: s.spec, enabled: !!r.enabled, createdAt: r.created_at, updatedAt: r.updated_at } : null;
}
const listSetups = (): Setup[] => (sqlite.prepare("SELECT * FROM daily_rank_setups WHERE deleted_at IS NULL ORDER BY id").all() as any[]).map(rowToSetup).filter((s): s is Setup => !!s);
const getSetup = (id: number): Setup | null => { const r = sqlite.prepare("SELECT * FROM daily_rank_setups WHERE id = ? AND deleted_at IS NULL").get(id); return r ? rowToSetup(r) : null; };
const stateOf = (id: number, mode: string): any => sqlite.prepare("SELECT * FROM daily_rank_state WHERE setup_id = ? AND mode = ?").get(id, mode);
const runRows = (id: number, mode: string, hash: string): any[] => sqlite.prepare("SELECT date, kind, computed_at, n, payload FROM daily_rank_runs WHERE setup_id = ? AND mode = ? AND hash = ? ORDER BY date").all(id, mode, hash) as any[];
const newestDate = (id: number, mode: string, hash: string): string | null => (sqlite.prepare("SELECT MAX(date) AS d FROM daily_rank_runs WHERE setup_id = ? AND mode = ? AND hash = ?").get(id, mode, hash) as any)?.d ?? null;

/** dist/dailyRanksWorker.mjs in a build, server/dailyRanks/worker.ts (through tsx) in dev. */
function workerSpec(): string {
  const entryDir = path.dirname(process.argv[1] ?? "");
  for (const dir of [typeof __dirname !== "undefined" ? __dirname : null, entryDir]) {
    const built = dir ? path.join(dir, "dailyRanksWorker.mjs") : "";
    if (built && fs.existsSync(built)) return built;
  }
  return path.join(entryDir, "dailyRanks", "workerDev.mjs");
}

function runWorker(input: DailyWorkerInput): Promise<DailyWorkerOutput> {
  return new Promise((resolve, reject) => {
    const w = new Worker(workerSpec(), { resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB }, workerData: input });
    let done = false;
    const end = (fn: () => void) => { if (done) return; done = true; clearTimeout(timer); void w.terminate(); fn(); };
    const timer = setTimeout(() => end(() => reject(new Error(`timed out after ${Math.round(JOB_TIMEOUT_MS / 60_000)} min`))), JOB_TIMEOUT_MS);
    w.on("message", (m: any) => end(() => (m?.type === "result" ? resolve(m.output) : reject(new Error(m?.error ?? "the worker failed")))));
    w.on("error", (e: any) => end(() => reject(new Error(e?.code === "ERR_WORKER_OUT_OF_MEMORY" ? `out of memory (${WORKER_HEAP_MB} MB cap)` : e?.message ?? String(e)))));
    w.on("exit", (code) => end(() => reject(new Error(`the worker exited with ${code}`))));
  });
}

const daysSince = (iso: string | null | undefined) => (iso ? (Date.now() - Date.parse(iso)) / 86_400_000 : Infinity);

/** One setup: run, store, say how it went. Never throws. */
async function runSetup(setup: Setup, reason: string): Promise<string> {
  const t0 = Date.now(), mode = getActiveMode(), hash = setupHash(setup.spec);
  const prev = stateOf(setup.id, mode);
  const put = (v: { ok: boolean; status: string; latest?: Buffer | null; test?: string | null; record?: string | null }) => {
    // A failed run keeps the last good list's detail, test and record.
    const keep = prev?.hash === hash;
    sqlite.prepare("INSERT INTO daily_rank_state (setup_id, mode, hash, at, ok, status, ms, latest, test, record) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (setup_id, mode) DO UPDATE SET hash=excluded.hash, at=excluded.at, ok=excluded.ok, status=excluded.status, ms=excluded.ms, latest=excluded.latest, test=excluded.test, record=excluded.record")
      .run(setup.id, mode, hash, new Date().toISOString(), v.ok ? 1 : 0, v.status, Date.now() - t0, v.latest ?? (keep ? prev.latest : null), v.test ?? (keep ? prev.test : null), v.record ?? (keep ? prev.record : null));
  };
  try {
    const have: StoredList[] = runRows(setup.id, mode, hash).map((r) => ({ date: r.date, kind: r.kind, names: ((unzip(r.payload) as DailyRun | null)?.names ?? []).map((x) => ({ t: x.t, s: x.s, a: x.a })) }));
    const lastTest = prev?.hash === hash ? (parse(prev.test) as DailyTest | null) : null;
    // The group has grown or shrunk by a fifth since its test: what was tested isn't what is ranked.
    const size = have[have.length - 1]?.names.length ?? 0, resized = !!lastTest && size > 0 && Math.abs(size - lastTest.names) > lastTest.names / 5;
    const out = await runWorker({
      baseUrl: `http://127.0.0.1:${process.env.PORT || "5000"}`, mode,
      job: { spec: setup.spec, hash, now: nyClock(), have, test: daysSince(lastTest?.at) >= TEST_EVERY_DAYS || resized },
    });
    // The setup may have been changed or deleted, or the data mode switched, while it ran.
    const nowSetup = getSetup(setup.id);
    if (!nowSetup || setupHash(nowSetup.spec) !== hash) return `${setup.name}: changed while it ran — not stored`;
    if (getActiveMode() !== mode) return `${setup.name}: the data mode changed while it ran — not stored`;
    const insert = sqlite.prepare(`INSERT INTO daily_rank_runs (setup_id, mode, hash, date, kind, computed_at, n, payload) VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT (setup_id, mode, hash, date) DO UPDATE SET kind=excluded.kind, computed_at=excluded.computed_at, n=excluded.n, payload=excluded.payload
      WHERE daily_rank_runs.kind <> 'live' OR excluded.kind = 'live'`);
    const last = out.runs[out.runs.length - 1];
    const status = `${last.names.length} names · ${last.pairs.toLocaleString("en-US")} pairs · closes of ${last.date}${out.runs.length > 1 ? ` · ${out.runs.length - 1} earlier day${out.runs.length > 2 ? "s" : ""} filled in` : ""}${out.dropped.length ? ` · ${out.dropped.length} not ranked` : ""}`;
    sqlite.transaction(() => {
      for (const r of out.runs) insert.run(setup.id, mode, hash, r.date, r.kind, r.computedAt, r.names.length, zip(r));
      put({ ok: true, status, latest: zip({ detail: out.detail, dropped: out.dropped, labels: out.labels, kinds: out.kinds } satisfies LatestExtras), test: out.test ? JSON.stringify(out.test) : null, record: JSON.stringify(out.record) });
    })();
    return `${setup.name}: ${status} · ${((Date.now() - t0) / 1000).toFixed(1)}s (load ${(out.ms.load / 1000).toFixed(1)}, score ${(out.ms.score / 1000).toFixed(1)}, record ${(out.ms.test / 1000).toFixed(1)}) · ${reason}`;
  } catch (e: any) {
    const error = e?.message ?? String(e);
    put({ ok: false, status: error });
    return `${setup.name}: failed — ${error}`;
  }
}

const EVENING_UTC = process.env.DAILY_RANKS_EVENING_UTC || "23:05";
const MORNING_UTC = process.env.DAILY_RANKS_MORNING_UTC || "10:00";

let scheduled = false;
const state: DailyRanksState = { running: null, queued: [], nextScheduledAt: null };
const stateNow = (): DailyRanksState => ({ ...state, nextScheduledAt: scheduled ? nextEveningRun(new Date(), EVENING_UTC) : null });
const queue: Array<{ id: number; reason: string }> = [];
let pump: Promise<void> | null = null;

/** Add setups to the one queue; each runs after the one before it finishes. */
export function enqueueDailyRanks(ids: number[], reason: string): Promise<void> {
  for (const id of ids) if (state.running !== id && !queue.some((q) => q.id === id)) queue.push({ id, reason });
  state.queued = queue.map((q) => q.id);
  pump ??= (async () => {
    while (queue.length) {
      const q = queue.shift()!;
      const setup = getSetup(q.id);
      state.running = q.id;
      state.queued = queue.map((x) => x.id);
      if (setup) console.log(`[daily-ranks] ${await runSetup(setup, q.reason)}`);
      state.running = null;
    }
  })().finally(() => { pump = null; state.running = null; state.queued = []; });
  return pump;
}

/** The last trading day whose closes the evening run has (or will have had). */
function lastClosedDay(): string {
  const now = nyClock();
  const d = new Date(`${now.date}T12:00:00Z`);
  if (!isNyseTradingDay(now.date) || now.mins < 17 * 60 + 30) do d.setUTCDate(d.getUTCDate() - 1); while (!isNyseTradingDay(d.toISOString().slice(0, 10)));
  return d.toISOString().slice(0, 10);
}
const behind = (s: Setup): boolean => (newestDate(s.id, getActiveMode(), setupHash(s.spec)) ?? "") < lastClosedDay();
/** Holds a name that trades outside the US (its close arrives on another clock). */
const tradesAbroad = (s: Setup): boolean => {
  const last = runRows(s.id, getActiveMode(), setupHash(s.spec)).pop();
  return !!last && ((unzip(last.payload) as DailyRun | null)?.names ?? []).some((x) => !isUsListedSymbol(x.t));
};

const msUntil = (hourUtc: number, minute: number) => {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc, minute));
  if (next.getTime() <= now.getTime() + 60_000) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
};

const infoOf = (s: Setup): DailySetupInfo => {
  const mode = getActiveMode(), hash = setupHash(s.spec), st = stateOf(s.id, mode);
  const agg = sqlite.prepare("SELECT MAX(date) AS date, SUM(kind = 'live') AS live, COUNT(*) AS lists FROM daily_rank_runs WHERE setup_id = ? AND mode = ? AND hash = ?").get(s.id, mode, hash) as any;
  return {
    id: s.id, name: s.name, spec: s.spec, enabled: s.enabled, hash, createdAt: s.createdAt, updatedAt: s.updatedAt,
    last: st && st.hash === hash ? { at: st.at, ok: !!st.ok, status: st.status, ms: st.ms } : null,
    date: agg?.date ?? null, lists: agg?.lists ?? 0, live: agg?.live ?? 0,
  };
};

export function registerDailyRanksRoutes(app: Express, schedule: boolean): void {
  if (schedule) {
    scheduled = true;
    const arm = (at: string, pick: () => Setup[]) => {
      const [h, m] = at.split(":").map(Number);
      const loop = () => {
        setTimeout(async () => {
          try {
            // The lists read the day's closes and multiples: wait for the price extension.
            if (!(await priceExtensionSettled())) console.warn("[daily-ranks] the price extension is still running; ranking what is there");
            const ids = pick().map((s) => s.id);
            if (ids.length) await enqueueDailyRanks(ids, `scheduled ${at} UTC`);
          } catch (e: any) { console.error("[daily-ranks]", e?.message ?? e); }
          loop();
        }, msUntil(h, m));
      };
      loop();
    };
    // 23:05 UTC = 6:05 PM New York in winter, 7:05 PM in summer: after the 22:15 price extension.
    arm(EVENING_UTC, () => (isNyseTradingDay(nyClock().date) ? listSetups().filter((s) => s.enabled) : []));
    // Names that trade abroad, and setups the evening missed.
    arm(MORNING_UTC, () => listSetups().filter((s) => s.enabled && (behind(s) || tradesAbroad(s))));
    const catchUp = (delay: number) => setTimeout(() => {
      const ids = listSetups().filter((s) => s.enabled && behind(s)).map((s) => s.id);
      if (ids.length) void priceExtensionSettled().then(() => enqueueDailyRanks(ids, "catch-up"));
    }, delay);
    catchUp(4 * 60_000);
    onDataModeChanged(() => catchUp(40_000));
    console.log("[daily-ranks] scheduled: " + EVENING_UTC + " UTC trading days + " + MORNING_UTC + " UTC; catch-up in 4 min if a list is missing");
  }

  const idOf = (req: any) => Number(req.params.id);
  const bad = (res: any, error: string, code = 400) => res.status(code).json({ error });

  app.get("/api/daily-ranks", (_req, res) => res.json({ setups: listSetups().map(infoOf), state: stateNow(), mode: getActiveMode() }));

  // Every list's newest places in one answer, for the Book's column and Weekly Ranks › Vs models.
  app.get("/api/daily-ranks/places", (_req, res) => {
    const mode = getActiveMode(), lists: PlaceList[] = [];
    for (const s of listSetups()) {
      const hash = setupHash(s.spec);
      const row = sqlite.prepare("SELECT payload, (SELECT COUNT(*) FROM daily_rank_runs WHERE setup_id = r.setup_id AND mode = r.mode AND hash = r.hash) AS lists FROM daily_rank_runs r WHERE setup_id = ? AND mode = ? AND hash = ? ORDER BY date DESC LIMIT 1").get(s.id, mode, hash) as any;
      const run = row ? (unzip(row.payload) as DailyRun | null) : null;
      if (run) lists.push({ id: s.id, name: s.name, hash, key: groupKey(s.spec.group), judging: s.spec.judging.label, tau: s.spec.judging.tau, date: run.date, lists: row.lists, n: run.names.length, names: Object.fromEntries(run.names.map((x) => [x.t, [x.r, x.s, x.a]])) });
    }
    res.json({ lists, mode } satisfies DailyPlaces);
  });

  // { name, spec, enabled } → a new setup, run at once. With an id: the same, changed.
  app.post(["/api/daily-ranks/setups", "/api/daily-ranks/setups/:id"], (req, res) => {
    const id = req.params.id === undefined ? null : Number(req.params.id);
    const old = id === null ? null : getSetup(id);
    if (id !== null && !old) return bad(res, "unknown setup", 404);
    const name = String(req.body?.name ?? old?.name ?? "").trim().slice(0, 80);
    if (!name) return bad(res, "give it a name");
    if (listSetups().some((s) => s.id !== id && s.name.toLowerCase() === name.toLowerCase())) return bad(res, `"${name}" already exists`);
    const n = req.body?.spec === undefined && old ? { spec: old.spec } : normalizeSetupSpec(req.body?.spec);
    if ("error" in n) return bad(res, n.error);
    // The editor doesn't know the sizing settings: without any, the saved ones stay.
    if (!n.spec.sizes && old?.spec.sizes) n.spec.sizes = old.spec.sizes;
    const enabled = req.body?.enabled === undefined ? old?.enabled ?? true : !!req.body.enabled;
    const now = new Date().toISOString();
    let saved: number;
    if (old) {
      sqlite.prepare("UPDATE daily_rank_setups SET name = ?, spec = ?, enabled = ?, updated_at = ? WHERE id = ?").run(name, JSON.stringify(n.spec), enabled ? 1 : 0, now, old.id);
      saved = old.id;
    } else {
      if (listSetups().length >= MAX_SETUPS) return bad(res, `the limit is ${MAX_SETUPS} setups`);
      saved = Number(sqlite.prepare("INSERT INTO daily_rank_setups (name, spec, enabled, created_at, updated_at) VALUES (?,?,?,?,?)").run(name, JSON.stringify(n.spec), enabled ? 1 : 0, now, now).lastInsertRowid);
    }
    const setup = getSetup(saved)!;
    if (!old || setupHash(old.spec) !== setupHash(setup.spec)) void enqueueDailyRanks([saved], old ? "changed" : "new");
    res.json({ setup: infoOf(setup), state: stateNow() });
  });

  app.delete("/api/daily-ranks/setups/:id", (req, res) => {
    const s = getSetup(idOf(req));
    if (!s) return bad(res, "unknown setup", 404);
    sqlite.prepare("UPDATE daily_rank_setups SET deleted_at = ?, enabled = 0 WHERE id = ?").run(new Date().toISOString(), s.id);
    res.json({ ok: true });
  });

  app.post("/api/daily-ranks/setups/:id/run", (req, res) => {
    const s = getSetup(idOf(req));
    if (!s) return bad(res, "unknown setup", 404);
    void enqueueDailyRanks([s.id], "run now");
    res.json({ started: true, state: stateNow() });
  });

  // The newest list with the two it is compared with, the names' detail, the test and the record.
  app.get("/api/daily-ranks/setups/:id/latest", (req, res) => {
    const s = getSetup(idOf(req));
    if (!s) return bad(res, "unknown setup", 404);
    const mode = getActiveMode(), hash = setupHash(s.spec), st = stateOf(s.id, mode);
    const rows = runRows(s.id, mode, hash), at = (back: number): DailyRun | null => { const r = rows[rows.length - 1 - back]; return r ? unzip(r.payload) : null; };
    const same = st?.hash === hash, extras = same ? (unzip(st.latest) as LatestExtras | null) : null;
    const run = at(0);
    // A week ago by date, so filled-in weekly lists compare correctly too.
    const weekAgo = run ? new Date(Date.parse(run.date) - 7 * 86_400_000).toISOString().slice(0, 10) : "";
    const weekRow = [...rows].reverse().find((r) => r.date <= weekAgo);
    // "1 day" compares with the session before (a long weekend at most); a list filled in weekly has none.
    const prev = at(1), dayBefore = run && prev && Date.parse(run.date) - Date.parse(prev.date) <= 5 * 86_400_000 ? prev : null;
    const places = (r: DailyRun | null) => (r ? { date: r.date, places: Object.fromEntries(r.names.map((x) => [x.t, x.r])) } : null);
    const out: DailyLatest = {
      setup: infoOf(s), run, prev: places(dayBefore), week: places(weekRow ? unzip(weekRow.payload) : null),
      detail: extras?.detail ?? null, dropped: extras?.dropped ?? [], labels: extras?.labels ?? {}, kinds: extras?.kinds ?? {},
      test: same ? (parse(st.test) as DailyTest | null) : null, record: same ? (parse(st.record) as DailyRecord | null) : null,
    };
    res.json(out);
  });

  // Every stored list of the current stretch, columns by name: { dates, kinds, r: {T: […]}, a: {T: […]} }.
  app.get("/api/daily-ranks/setups/:id/history", (req, res) => {
    const s = getSetup(idOf(req));
    if (!s) return bad(res, "unknown setup", 404);
    const rows = runRows(s.id, getActiveMode(), setupHash(s.spec));
    const r: Record<string, Array<number | null>> = {}, a: Record<string, Array<number | null>> = {};
    rows.forEach((row, d) => { for (const x of (unzip(row.payload) as DailyRun | null)?.names ?? []) { (r[x.t] ??= new Array(rows.length).fill(null))[d] = x.r; (a[x.t] ??= new Array(rows.length).fill(null))[d] = x.a; } });
    res.json({ dates: rows.map((x) => x.date), kinds: rows.map((x) => x.kind), counts: rows.map((x) => x.n), r, a });
  });
}
