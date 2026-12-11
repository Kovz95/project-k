// Direction Ranks (docs/signal-performance-and-direction-ranks-plan.md §6): the hourly job, its
// storage, and what the page reads (stockAlerts/vizActions/direction-actions.ts).
//
// A group is kept up to date after every hourly candle and every evening: the names with alerts
// always, any other for two weeks after it was last opened. Each run works in a worker thread with
// the client's own code (worker.ts → lib/directionRun), one at a time.
//
// Two tables: direction_groups holds each group's newest lists (stocks and pairs) and its record;
// direction_runs keeps every run's stock scores, so the record can say how lists made live did. A
// run is made before the next candle finishes, so nothing stored here was written with hindsight.
import path from "path";
import fs from "fs";
import { gunzipSync, gzipSync } from "zlib";
import { Worker } from "worker_threads";
import { sqlite } from "../storage";
import { getActiveMode, onDataModeChanged } from "../dataMode";
import { priceExtensionSettled } from "../priceExtension";
import { nyClock } from "@shared/usMarketCalendar";
import { DEFAULT_DIRECTION_GROUP, DIRECTION_RECIPE, isDirectionGroupKey, type DirectionGroupKey, type DirectionLists, type Score } from "@/lib/directionRank";
import type { DirectionRecord } from "@/lib/directionRecord";
import type { DirectionJob, DirectionOutput, LiveList } from "@/lib/directionRun";
import type { Dropped } from "@/lib/dailyRank";
import { alertNames, alertPortfolios } from "./names";
import { dueSlot, minutesToNext, settledDay, type Slot } from "./schedule";
import type { DirectionWorkerInput } from "./worker";

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS direction_groups (
    key       TEXT    PRIMARY KEY,
    label     TEXT    NOT NULL,
    opened_at TEXT    NOT NULL,
    recipe    INTEGER,
    slot      TEXT,
    at        TEXT,
    ok        INTEGER,
    status    TEXT,
    ms        INTEGER,
    lists     BLOB,
    record    TEXT
  );
  CREATE TABLE IF NOT EXISTS direction_runs (
    key         TEXT    NOT NULL,
    recipe      INTEGER NOT NULL,
    slot        TEXT    NOT NULL,
    date        TEXT    NOT NULL,
    kind        TEXT    NOT NULL,
    computed_at TEXT    NOT NULL,
    n           INTEGER NOT NULL,
    payload     BLOB    NOT NULL,
    PRIMARY KEY (key, recipe, slot)
  );
`);

const TIMEOUT_MS = 15 * 60_000, WORKER_HEAP_MB = 1536;
/** A group nobody has opened for this long stops being run; opening it runs it again. */
const FOLLOW_DAYS = 14, MAX_FOLLOWED = 12;
const RECORD_EVERY_DAYS = 7;
/** A candle the price feed hasn't finished yet: look again this much later, this many times. */
const RETRY_MS = 8 * 60_000, RETRIES = 2;
/** Hourly prices fetched less than this after a candle's end may not hold its final close. */
const SETTLE_MINS = 5;

const zip = (v: unknown) => gzipSync(JSON.stringify(v));
const unzip = (b: Buffer | null | undefined): any => { if (!b) return null; try { return JSON.parse(gunzipSync(b).toString("utf8")); } catch { return null; } };

interface GroupRow { key: string; label: string; opened_at: string; recipe: number | null; slot: string | null; at: string | null; ok: number | null; status: string | null; ms: number | null; lists: Buffer | null; record: string | null }
/** What a run leaves for the page. */
export interface DirectionPayload { lists: DirectionLists; labels: Record<string, string>; kinds: Record<string, string>; dropped: Dropped[]; /** When these lists were made: a failed run later keeps them. */ madeAt: string }

const rowOf = (key: string): GroupRow | undefined => sqlite.prepare("SELECT * FROM direction_groups WHERE key = ?").get(key) as GroupRow | undefined;
const followed = (): GroupRow[] => {
  const since = new Date(Date.now() - FOLLOW_DAYS * 86_400_000).toISOString();
  const rows = sqlite.prepare("SELECT * FROM direction_groups WHERE key = ? OR opened_at >= ? ORDER BY key = ? DESC, opened_at DESC").all(DEFAULT_DIRECTION_GROUP, since, DEFAULT_DIRECTION_GROUP) as GroupRow[];
  return rows.slice(0, MAX_FOLLOWED);
};

function workerSpec(): string {
  const entryDir = path.dirname(process.argv[1] ?? "");
  for (const dir of [typeof __dirname !== "undefined" ? __dirname : null, entryDir]) {
    const built = dir ? path.join(dir, "directionRanksWorker.mjs") : "";
    if (built && fs.existsSync(built)) return built;
  }
  return path.join(entryDir, "directionRanks", "workerDev.mjs");
}

function runWorker(input: DirectionWorkerInput): Promise<DirectionOutput> {
  return new Promise((resolve, reject) => {
    const w = new Worker(workerSpec(), { resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB }, workerData: input });
    let done = false;
    const end = (fn: () => void) => { if (done) return; done = true; clearTimeout(timer); void w.terminate(); fn(); };
    const timer = setTimeout(() => end(() => reject(new Error(`timed out after ${Math.round(TIMEOUT_MS / 60_000)} min`))), TIMEOUT_MS);
    w.on("message", (m: any) => end(() => (m?.type === "result" ? resolve(m.output) : reject(new Error(m?.error ?? "the worker failed")))));
    w.on("error", (e: any) => end(() => reject(new Error(e?.code === "ERR_WORKER_OUT_OF_MEMORY" ? `out of memory (${WORKER_HEAP_MB} MB cap)` : e?.message ?? String(e)))));
    w.on("exit", (code) => end(() => reject(new Error(`the worker exited with ${code}`))));
  });
}

async function namesOf(key: DirectionGroupKey): Promise<string[] | null> {
  if (key === "alerts") {
    const names = await alertNames().catch(() => { throw new Error("the alert app didn't answer, so its names couldn't be read"); });
    if (!names.length) throw new Error("no stock has an alert yet");
    return names;
  }
  if (!key.startsWith("portfolio:")) return null;
  const p = (await alertPortfolios().catch(() => { throw new Error("the alert app didn't answer, so the portfolio couldn't be read"); })).find((x) => `portfolio:${x.id}` === key);
  if (!p) throw new Error("this portfolio no longer exists");
  return p.names;
}

/** The evening lists made live: one per trading day, with the scores they were made with. */
function liveLists(key: string): LiveList[] {
  const rows = sqlite.prepare("SELECT date, payload FROM direction_runs WHERE key = ? AND recipe = ? AND kind = 'evening' ORDER BY date").all(key, DIRECTION_RECIPE) as { date: string; payload: Buffer }[];
  return rows.flatMap((r) => { const p = unzip(r.payload) as { names: string[]; s: Score[][] } | null; return p ? [{ date: r.date, names: p.names, s: p.s }] : []; });
}

/** The candle's end (or the close) that a slot waits for, as epoch ms. */
function candleMs(slot: Slot, nowMs: number): number {
  const now = nyClock(nowMs), wall = (date: string, mins: number) => Date.parse(`${date}T00:00:00Z`) + mins * 60_000;
  return nowMs - (wall(now.date, now.mins) - wall(slot.date, slot.candle));
}

/** One group: run, store, say how it went. Never throws. Returns whether the newest candle was still missing. */
async function runGroup(key: DirectionGroupKey, reason: string, withRecord: boolean): Promise<{ line: string; waiting: boolean }> {
  const t0 = Date.now(), clock = nyClock(t0), slot = dueSlot(clock), was = rowOf(key), label = was?.label ?? key;
  const put = (v: { ok: boolean; status: string; payload?: DirectionPayload; record?: DirectionRecord | null }) =>
    sqlite.prepare("UPDATE direction_groups SET recipe = ?, slot = ?, at = ?, ok = ?, status = ?, ms = ?, lists = COALESCE(?, lists), record = COALESCE(?, record) WHERE key = ?")
      .run(DIRECTION_RECIPE, v.ok ? slot.id : was?.slot ?? null, new Date().toISOString(), v.ok ? 1 : 0, v.status, Date.now() - t0, v.payload ? zip(v.payload) : null, v.record ? JSON.stringify(v.record) : null, key);
  try {
    const wants = candleMs(slot, t0);
    const job: DirectionJob = {
      group: key, names: await namesOf(key), now: t0, through: settledDay(clock), freshFrom: Math.min(t0, wants + SETTLE_MINS * 60_000),
      refreshDaily: slot.kind === "evening", record: withRecord ? { live: liveLists(key) } : null,
    };
    const out = await runWorker({ baseUrl: `http://127.0.0.1:${process.env.PORT || "5000"}`, mode: getActiveMode(), job });
    const n = out.lists.names.length, hourEnd = Date.parse(out.lists.bars.hourly ?? "");
    const waiting = !(hourEnd >= wants - 60_000);
    const status = `${n} names, ${((n * (n - 1)) / 2).toLocaleString("en-US")} pairs${out.dropped.length ? `, ${out.dropped.length} not fully read` : ""}`;
    const computedAt = new Date().toISOString();
    sqlite.transaction(() => {
      put({ ok: true, status, payload: { lists: out.lists, labels: out.labels, kinds: out.kinds, dropped: out.dropped, madeAt: computedAt }, record: out.record });
      sqlite.prepare("INSERT OR REPLACE INTO direction_runs (key, recipe, slot, date, kind, computed_at, n, payload) VALUES (?,?,?,?,?,?,?,?)")
        .run(key, DIRECTION_RECIPE, slot.id, slot.date, slot.kind, computedAt, n, zip({ names: out.lists.names, s: out.lists.s, bars: out.lists.bars }));
    })();
    return { waiting, line: `${label}: ${status} · ${slot.id}${waiting ? " (its candle isn't in yet)" : ""} · ${((Date.now() - t0) / 1000).toFixed(1)}s (load ${(out.ms.load / 1000).toFixed(1)}, score ${(out.ms.score / 1000).toFixed(1)}${out.record ? `, record ${(out.ms.record / 1000).toFixed(1)}` : ""}) · ${reason}` };
  } catch (e: any) {
    const error = e?.message ?? String(e);
    put({ ok: false, status: error });
    return { waiting: false, line: `${label}: failed: ${error}` };
  }
}

// ── One queue ───────────────────────────────────────────────────────────────

interface Want { key: DirectionGroupKey; reason: string; record: boolean; tries: number }
const queue: Want[] = [];
let running: string | null = null;
let pump: Promise<void> | null = null;
let scheduled = false;

const recordIsOld = (r: GroupRow | undefined): boolean => {
  const rec = r?.record ? (JSON.parse(r.record) as DirectionRecord) : null;
  const n = (unzip(r?.lists) as DirectionPayload | null)?.lists.names.length ?? 0;
  return !rec || r?.recipe !== DIRECTION_RECIPE || Date.now() - Date.parse(rec.at) > RECORD_EVERY_DAYS * 86_400_000 || Math.abs(rec.names - n) > n / 5;
};

function enqueue(keys: DirectionGroupKey[], reason: string, record = false, tries = 0): void {
  for (const key of keys) if (!queue.some((q) => q.key === key && q.record === record)) queue.push({ key, reason, record, tries });
  pump ??= (async () => {
    while (queue.length) {
      const q = queue.shift()!;
      if (!rowOf(q.key)) continue;
      running = q.key;
      const r = await runGroup(q.key, q.reason, q.record);
      console.log(`[direction-ranks] ${r.line}`);
      running = null;
      if (r.waiting && !q.record && scheduled && q.tries < RETRIES) setTimeout(() => enqueue([q.key], "retry", false, q.tries + 1), RETRY_MS).unref?.();
      // The record reads years of hourly prices: after the lists are up, in the evening or for a new group.
      const now = rowOf(q.key);
      if (now?.ok && !q.record && recordIsOld(now) && (!now.record || dueSlot(nyClock()).kind === "evening")) enqueue([q.key], "record", true);
    }
  })().finally(() => { pump = null; running = null; });
}

const behind = (r: GroupRow): boolean => r.slot !== dueSlot(nyClock()).id || r.recipe !== DIRECTION_RECIPE || !r.lists;

/** Keeps a group up to date from now on, and runs it when its lists are missing or behind. */
export function followDirectionGroup(key: unknown, label: unknown, force = false): void {
  if (!isDirectionGroupKey(key)) throw new Error("Unknown group");
  const name = (typeof label === "string" ? label.trim().slice(0, 120) : "") || rowOf(key)?.label || key;
  sqlite.prepare("INSERT INTO direction_groups (key, label, opened_at) VALUES (?,?,?) ON CONFLICT (key) DO UPDATE SET label = excluded.label, opened_at = excluded.opened_at").run(key, name, new Date().toISOString());
  if (force || behind(rowOf(key)!)) enqueue([key], force ? "run now" : "opened");
}

export interface DirectionView {
  key: DirectionGroupKey;
  label: string;
  /** The newest lists; null before the first run. */
  data: DirectionPayload | null;
  record: DirectionRecord | null;
  /** How the last run went. */
  last: { at: string; ok: boolean; status: string; ms: number } | null;
  running: boolean;
  queued: boolean;
  /** Newer candles have finished than these lists hold. */
  behind: boolean;
  /** When the next run starts; null where the hourly job is off. */
  nextAt: string | null;
}

export function directionView(key: unknown): DirectionView {
  if (!isDirectionGroupKey(key)) throw new Error("Unknown group");
  const r = rowOf(key), data = r?.recipe === DIRECTION_RECIPE ? (unzip(r.lists) as DirectionPayload | null) : null;
  return {
    key, label: r?.label ?? key, data, record: data && r?.record ? JSON.parse(r.record) : null,
    last: r?.at ? { at: r.at, ok: !!r.ok, status: r.status ?? "", ms: r.ms ?? 0 } : null,
    running: running === key, queued: queue.some((q) => q.key === key), behind: !r || behind(r),
    nextAt: scheduled ? new Date(Math.floor(Date.now() / 60_000) * 60_000 + minutesToNext(nyClock()) * 60_000).toISOString() : null,
  };
}

export { alertPortfolios } from "./names";

/** Production (or DIRECTION_RANKS_HOURLY=1): look every minute for a run that is due. */
export function startDirectionRanks(): void {
  if (scheduled) return;
  scheduled = true;
  sqlite.prepare("INSERT OR IGNORE INTO direction_groups (key, label, opened_at) VALUES (?,?,?)").run(DEFAULT_DIRECTION_GROUP, "Names with alerts", new Date().toISOString());
  let asked = "";
  const tick = async () => {
    const slot = dueSlot(nyClock());
    if (slot.id === asked) return;
    asked = slot.id;
    if (slot.kind === "evening") await priceExtensionSettled().catch(() => undefined);
    enqueue(followed().filter(behind).map((r) => r.key), slot.id);
  };
  // Three minutes after a start, so a deploy's own warm-up comes first.
  setTimeout(() => { void tick(); setInterval(() => void tick(), 60_000); }, 3 * 60_000);
  onDataModeChanged(() => setTimeout(() => enqueue(followed().filter((r) => r.key !== "alerts" && !r.key.startsWith("portfolio:")).map((r) => r.key), "data mode changed"), 60_000));
  console.log("[direction-ranks] scheduled: 10 min after each hourly candle and 7:20 PM New York; first look in 3 min");
}
