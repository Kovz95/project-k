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
//   GET  /api/bars/prices/:ticker a viz ticker's store prices, as the Yahoo readers take them (read.ts; step 5)
//   GET  /api/bars/compare        every Global Universe name's store prices against its Yahoo cache: counts
//                                 (compareRead.ts; ?since=ISO, ?names=1 adds each name's row). 202 while it runs.
import fs from "fs";
import path from "path";
import type { Express } from "express";
import { BAR_KINDS, KIND_COLUMNS, isoOf } from "./format";
import { BarStore } from "./store";
import { checkBars, syncBars, type CheckResult, type SyncResult } from "./sync";
import { storePrices } from "./read";
import { compareRead, totalsOf, type ReadCompare, type ReadCompareTotals } from "./compareRead";
import { getActiveMode } from "../dataMode";
import { liveGlobalUniverse } from "../universeSync";
import { readCachedPrices } from "../yahooPrices";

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

/** The Yahoo cache's age a comparison accepts: the nightly ADV run refreshes it daily. */
const COMPARE_YAHOO_AGE_MS = 14 * 86_400_000;

interface CompareAnswer {
  at: string;
  ms: number;
  since: string;
  mode: string;
  /** Names the joined universe lists with a store symbol; of them, the ones with no Yahoo cache, or no store bars. */
  listed: number;
  noYahoo: number;
  noStore: number;
  totals: ReadCompareTotals;
  /** The same counts by the store symbol's exchange suffix ("US" for none). */
  byExchange: Record<string, ReadCompareTotals>;
  rows?: Array<ReadCompare & { ticker: string; symbol: string }>;
}

let comparing: { since: string; p: Promise<CompareAnswer> } | null = null;
let lastCompare: CompareAnswer | null = null;
let compareError: string | null = null;

/** Every listed Global Universe name of the active mode: its Yahoo cache (never fetched) against its store prices. */
async function compareAllNames(since: string): Promise<CompareAnswer> {
  const t0 = Date.now(), mode = getActiveMode();
  const live = await liveGlobalUniverse(mode);
  const s = getStore();
  const rows: Array<ReadCompare & { ticker: string; symbol: string }> = [];
  let listed = 0, noYahoo = 0, noStore = 0, k = 0;
  for (const r of live.records) {
    const ticker = String(r.ticker ?? "").toUpperCase();
    if (!ticker || !r.alertSymbol || r.listed === false) continue;
    listed++;
    // Yield now and then: a few thousand JSON files are read here, and the server keeps answering meanwhile.
    if (++k % 20 === 0) await new Promise<void>((res) => setImmediate(res));
    const store = storePrices(s, ticker);
    if (!store) { noStore++; continue; }
    const yahoo = readCachedPrices(ticker, COMPARE_YAHOO_AGE_MS);
    if (!yahoo?.dates?.length) { noYahoo++; continue; }
    const c = compareRead(yahoo, store, since);
    if (c) rows.push({ ticker, symbol: store.symbol, ...c });
  }
  const byExchange: Record<string, ReadCompareTotals> = {};
  const groups = new Map<string, ReadCompare[]>();
  for (const r of rows) {
    const ex = /\.([A-Z]+)$/.exec(r.symbol)?.[1] ?? "US";
    (groups.get(ex) ?? groups.set(ex, []).get(ex)!).push(r);
  }
  for (const [ex, g] of groups) byExchange[ex] = totalsOf(g);
  return { at: new Date().toISOString(), ms: Date.now() - t0, since, mode, listed, noYahoo, noStore, totals: totalsOf(rows), byExchange, rows };
}

export function registerBarsRoutes(app: Express, schedule: boolean): void {
  app.get("/api/bars/prices/:ticker", (req, res) => {
    const p = storePrices(getStore(), String(req.params.ticker));
    if (!p) return res.status(404).json({ error: "the copy of the store doesn't hold this name" });
    res.json(p);
  });
  // Answers the last comparison of that span when it is under 30 minutes old; else starts one (202) and the caller
  // asks again. One runs at a time.
  app.get("/api/bars/compare", (req, res) => {
    const since = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.since ?? "")) ? String(req.query.since) : "2010-01-01";
    if (lastCompare && lastCompare.since === since && Date.now() - Date.parse(lastCompare.at) < 30 * 60_000) {
      const { rows, ...counts } = lastCompare;
      return res.json(req.query.names === "1" ? { ...counts, rows } : counts);
    }
    if (comparing) return res.status(202).json({ running: comparing.since, error: compareError });
    compareError = null;
    comparing = {
      since,
      p: compareAllNames(since)
        .then((a) => (lastCompare = a))
        .catch((e) => { compareError = e?.message ?? String(e); throw e; })
        .finally(() => { comparing = null; }),
    };
    comparing.p.catch(() => {});
    res.status(202).json({ started: since });
  });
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
