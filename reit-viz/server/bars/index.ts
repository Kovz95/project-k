// viz's copy of the alert price database (docs/one-price-source-plan.md §3.2, step 4): every ticker's
// daily, weekly and monthly bars and its dividends, on viz's disk (BARS_DIR), kept in step with the store
// and checked against it. Nothing reads it yet: step 5 moves the Yahoo readers onto it.
//
// Production (or BARS_MIRROR=1): a sync every 15 minutes (the first, with an empty copy, reads everything:
// ~57M rows), and a full check every Saturday at 12:00 UTC and after a first sync, which reads again
// whole any ticker that differs.
//   GET  /api/bars/status         what is held, the last sync and check
//   GET  /api/bars/name/:ticker   one ticker's rows per kind: count, first and last day, the last row
//   POST /api/bars/sync           sync now
//   POST /api/bars/check          check now (?repair=0 only counts)
import fs from "fs";
import path from "path";
import type { Express } from "express";
import { BAR_KINDS, KIND_COLUMNS, isoOf } from "./format";
import { BarStore } from "./store";
import { checkBars, syncBars, type CheckResult, type SyncResult } from "./sync";

const SYNC_EVERY_MS = 15 * 60_000;
/** After a restart: leave the deploy to settle first. */
const FIRST_SYNC_MS = 5 * 60_000;
/** Saturday 12:00 UTC: no exchange trades and no job runs. */
const CHECK_UTC = { day: 6, h: 12 };

export interface BarsStatus {
  lastSync?: SyncResult;
  lastCheck?: CheckResult;
  lastError?: { at: string; what: "sync" | "check"; message: string };
}

let store: BarStore | null = null;
const getStore = () => (store ??= new BarStore());
let running: "sync" | "check" | null = null;
/** Runs one at a time, in order; asking for one already waiting adds nothing. */
let chain: Promise<void> = Promise.resolve();
const waiting = new Set<"sync" | "check">();

const statusFile = () => path.join(getStore().dir, "status.json");

function readStatus(): BarsStatus {
  try { return JSON.parse(fs.readFileSync(statusFile(), "utf8")); } catch { return {}; }
}

function writeStatus(patch: Partial<BarsStatus>): void {
  const next = { ...readStatus(), ...patch };
  fs.mkdirSync(path.dirname(statusFile()), { recursive: true });
  const tmp = `${statusFile()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next));
  fs.renameSync(tmp, statusFile());
}

const log = (msg: string) => console.log(`[bars] ${msg}`);

function run(what: "sync" | "check", repair = true): Promise<void> {
  if (waiting.has(what)) return chain;
  waiting.add(what);
  chain = chain.then(() => {
    waiting.delete(what);
    return runNow(what, repair);
  });
  return chain;
}

async function runNow(what: "sync" | "check", repair: boolean): Promise<void> {
  running = what;
  try {
    const { priceServiceSource } = await import("./source");
    const source = await priceServiceSource();
    const opts = { log };
    if (what === "sync") {
      const r = await syncBars(getStore(), source, opts);
      writeStatus({ lastSync: r });
      log(`${r.kind === "first" ? "first sync" : "sync"}: ${r.listed} listed, ${r.whole} whole, ${r.changed} changed, ${r.rowsRead} rows, ${r.removed} removed, ${(r.tookMs / 1000).toFixed(1)} s`);
      if (r.kind === "first") void run("check");
    } else {
      const r = await checkBars(getStore(), source, { ...opts, repair });
      writeStatus({ lastCheck: r });
      log(`check: ${r.compared} compared, ${r.matched} matched, ${r.missingHere} short here, ${r.extraHere} extra here, ${r.valuesDiffer} values, ${r.repaired} read again, ${r.stillDiffer} still differ, ${(r.tookMs / 1000).toFixed(1)} s${r.sample.length ? `; e.g. ${r.sample.slice(0, 5).join(" ")}` : ""}`);
    }
  } catch (e: any) {
    const message = e?.message ?? String(e);
    writeStatus({ lastError: { at: new Date().toISOString(), what, message } });
    log(`${what} failed: ${message}`);
  } finally {
    running = null;
  }
}

function msUntilCheck(now = new Date()): number {
  const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), CHECK_UTC.h));
  t.setUTCDate(t.getUTCDate() + ((CHECK_UTC.day - t.getUTCDay() + 7) % 7));
  if (t.getTime() <= now.getTime()) t.setUTCDate(t.getUTCDate() + 7);
  return t.getTime() - now.getTime();
}

export function registerBarsRoutes(app: Express, schedule: boolean): void {
  app.get("/api/bars/status", (_req, res) => {
    const s = getStore();
    const m = s.read();
    res.json({ scheduled: schedule, running, dir: s.dir, cursor: m.cursor, held: s.totals(), ...readStatus() });
  });
  app.get("/api/bars/name/:ticker", (req, res) => {
    const s = getStore();
    const ticker = String(req.params.ticker).toUpperCase();
    const entry = s.read().tickers[ticker];
    const kinds: Record<string, unknown> = {};
    for (const kind of BAR_KINDS) {
      const x = s.series(ticker, kind);
      if (!x || !x.days.length) continue;
      const n = x.days.length;
      kinds[kind] = {
        rows: n, first: isoOf(x.days[0]), last: isoOf(x.days[n - 1]),
        lastRow: Object.fromEntries(KIND_COLUMNS[kind].map((c, j) => [c, Number.isNaN(x.cols[j][n - 1]) ? null : x.cols[j][n - 1]])),
      };
    }
    if (!entry && !Object.keys(kinds).length) return res.status(404).json({ error: "not held" });
    res.json({ ticker, historyVersion: entry?.v ?? null, kinds });
  });
  // Answer at once; the run waits for one in progress.
  app.post("/api/bars/sync", (_req, res) => {
    const queued = !waiting.has("sync");
    void run("sync");
    res.status(202).json({ queued, running });
  });
  app.post("/api/bars/check", (req, res) => {
    const queued = !waiting.has("check");
    void run("check", req.query.repair !== "0");
    res.status(202).json({ queued, running });
  });

  if (!schedule) return;
  const syncLoop = (ms: number) => setTimeout(() => { void run("sync").finally(() => syncLoop(SYNC_EVERY_MS)); }, ms);
  syncLoop(FIRST_SYNC_MS);
  const checkLoop = () => setTimeout(() => { void run("check").finally(checkLoop); }, msUntilCheck());
  checkLoop();
  log(`copy of the alert price database in ${getStore().dir}: sync every ${SYNC_EVERY_MS / 60_000} min, check Saturdays ${CHECK_UTC.h}:00 UTC`);
}
