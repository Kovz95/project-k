// "Chart says" nightly (docs/absolute-direction-plan.md §3): one absolute up/down reading
// per name from its own chart (lib/absDirection), for every workbook name of the active
// mode and every Global Universe name the copy of the alert price store answers (with the
// price source switch on, as the hub answers it) or the Yahoo disk cache holds, plus the walk-forward
// record. Written per mode to <modeDataDir>/abs-direction.json; pages read it through
// GET /api/abs-direction (client lib/useAbsDirection), so no page loads prices for it.
//
// Runs twice a day: 22:40 UTC on trading days (after the 22:15 price extension adds the
// day's workbook bar) and 09:30 UTC (after the 07:20 ADV refresh fills the Yahoo cache with
// the previous close for the Global names the store doesn't hold); plus a catch-up after boot / a mode switch when the
// file is missing or old. The compute runs in a worker thread (~17 ms a name).
import fs from "fs";
import path from "path";
import { Worker } from "worker_threads";
import type { Express } from "express";
import { modeDataDir, getActiveMode, onDataModeChanged } from "../dataMode";
import { loadGlobalUniverseRecords, fetchSymbolFor } from "../advNightly";
import { HISTORY_START, resolvePriceSymbol, readCachedPrices, fetchYahooPricesPaced } from "../yahooPrices";
import { storeDailySymbol } from "../bars";
import { noteYahoo } from "../yahooLedger";
import { yahooIsOff } from "../yahooGate";
import { displaySymbolOf } from "@shared/priceSymbol";
import { nyClock, isNyseTradingDay } from "@shared/usMarketCalendar";
import { directionNow, type DirReading, type DirRecord } from "@/lib/absDirection";
import { engineOnNode } from "../engine";
import type { AbsDirInput, AbsDirOutput } from "./worker";

/** [score, parts, bars held, date read, 1 = workbook name] */
export type AbsDirRow = [number, string, number, string, 0 | 1];
export interface AbsDirFile {
  computedAt: string;
  mode: string;
  /** Newest date read across names. */
  asOf: string | null;
  /** fromStore: Global names read from the copy of the store (the rest from the Yahoo cache); absent before 2026-12-19. */
  counts: { workbook: number; global: number; missing: number; stale: number; fromStore?: number };
  record: { workbook: DirRecord; global: DirRecord };
  rows: Record<string, AbsDirRow>;
}

const FILE = "abs-direction.json";
const STALE_DAYS = 10;
const RECORD_YEARS = 10;
const TIMEOUT_MS = 30 * 60_000;
const fileFor = () => path.join(modeDataDir(), FILE);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

export function readAbsDirection(): AbsDirFile | null {
  try { return JSON.parse(fs.readFileSync(fileFor(), "utf8")) as AbsDirFile; } catch { return null; }
}

function workerSpec(): string {
  const entryDir = path.dirname(process.argv[1] ?? "");
  for (const dir of [typeof __dirname !== "undefined" ? __dirname : null, entryDir]) {
    const built = dir ? path.join(dir, "absDirectionWorker.mjs") : "";
    if (built && fs.existsSync(built)) return built;
  }
  return path.join(entryDir, "absDirection", "workerDev.mjs");
}

function runWorker(input: AbsDirInput): Promise<AbsDirOutput> {
  return new Promise((resolve, reject) => {
    const w = new Worker(workerSpec(), { resourceLimits: { maxOldGenerationSizeMb: 2048 }, workerData: input });
    let done = false;
    const end = (fn: () => void) => { if (done) return; done = true; clearTimeout(timer); void w.terminate(); fn(); };
    const timer = setTimeout(() => end(() => reject(new Error("timed out"))), TIMEOUT_MS);
    w.on("message", (m: any) => end(() => (m?.type === "result" ? resolve(m.result) : reject(new Error(m?.error ?? "worker failed")))));
    w.on("error", (e) => end(() => reject(e)));
    w.on("exit", (code) => end(() => reject(new Error(`worker exited with ${code}`))));
  });
}

const state = { running: false, lastError: null as string | null, lastRunMs: null as number | null, next: [] as string[] };
let current: Promise<AbsDirFile | null> | null = null;

export function computeAbsDirection(reason: string): Promise<AbsDirFile | null> {
  if (current) return current;
  state.running = true;
  current = (async () => {
    const t0 = Date.now();
    const dir = modeDataDir();
    const mode = getActiveMode();
    let tickers: string[] = [];
    try { tickers = fs.readdirSync(path.join(dir, "tickers")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)); } catch { /* no upload */ }
    // Global names: one entry per price symbol, keyed by every symbol a row may carry. The copy of the store answers
    // the names the hub would answer from it (the price source switch on: docs/one-price-source-plan.md step 5), the
    // Yahoo cache file the rest; the cache isn't refreshed for names the copy answers.
    const cacheDir = path.join(process.cwd(), "data", "yahoo-cache");
    const bySym = new Map<string, { keys: Set<string>; ticker: string }>();
    for (const rec of loadGlobalUniverseRecords()) {
      const sym = fetchSymbolFor(rec as any);
      if (!sym) continue;
      const e = bySym.get(sym) ?? { keys: new Set<string>(), ticker: String(rec.ticker || sym) };
      for (const k of [rec.ticker, (rec as any).fdsTicker, displaySymbolOf(rec as any), sym]) if (k) e.keys.add(String(k).toUpperCase());
      bySym.set(sym, e);
    }
    const global: AbsDirInput["global"] = [];
    let storeDir: string | null = null, fromStore = 0;
    for (const [sym, { keys, ticker }] of bySym) {
      const resolved = resolvePriceSymbol(sym);
      const held = storeDailySymbol(ticker, resolved);
      if (held) {
        storeDir = held.dir;
        fromStore++;
        global.push({ store: held.symbol, keys: [...keys] });
        continue;
      }
      // Step 8 part 3: with Yahoo off, a name the copy doesn't hold has no reading (no Yahoo cache file).
      if (yahooIsOff()) continue;
      const file = path.join(cacheDir, `${resolved.toUpperCase()}.json`);
      if (fs.existsSync(file)) {
        global.push({ file, keys: [...keys] });
        noteYahoo("daily", resolved); // step 8 part 1's ledger: a name read from Yahoo's cache
      }
    }
    const today = nyClock().date;
    const since = `${Number(today.slice(0, 4)) - RECORD_YEARS}${today.slice(4)}`;
    const res = await runWorker({ workbook: { dir, tickers }, global, since, ...(storeDir ? { store: { dir: storeDir, from: HISTORY_START } } : {}) });
    // Global rows whose prices stopped well before the rest are dropped (stale caches,
    // delistings). Per key the reading on the later date wins — a tie goes to the workbook
    // (its prices are what workbook pages chart), so a workbook name whose price extension
    // froze is read from its fresher Yahoo copy instead of showing an old reading.
    const newest = (w: boolean) => res.rows.reduce((m, r) => (r.w === w && r.r.a > m ? r.r.a : m), "");
    const asOfG = newest(false), asOfW = newest(true);
    const asOf = (asOfG > asOfW ? asOfG : asOfW) || null;
    const rows: Record<string, AbsDirRow> = {};
    let stale = 0, nW = 0, nG = 0;
    for (const { keys, r, w } of [...res.rows].sort((x, z) => Number(z.w) - Number(x.w))) {
      if (!w && asOfG && daysBetween(r.a, asOfG) > STALE_DAYS) { stale++; continue; }
      let used = false;
      for (const k of keys) {
        const prev = rows[k];
        if (prev && !(r.a > prev[3])) continue;
        rows[k] = [r.s, r.p, r.d, r.a, w ? 1 : 0];
        used = true;
      }
      if (used) { if (w) nW++; else nG++; }
    }
    const file: AbsDirFile = { computedAt: new Date().toISOString(), mode, asOf, counts: { workbook: nW, global: nG, missing: res.missing, stale, fromStore }, record: res.record, rows };
    const f = fileFor();
    fs.writeFileSync(f + ".tmp", JSON.stringify(file));
    fs.renameSync(f + ".tmp", f);
    state.lastRunMs = Date.now() - t0;
    console.log(`[abs-direction] ${mode} (${reason}): ${nW} workbook + ${nG} global names (${fromStore} read from the store), ${res.missing} missing, ${stale} stale, as of ${asOf} · ${(state.lastRunMs / 1000).toFixed(1)}s`);
    state.lastError = null;
    return file;
  })()
    .catch((e: any) => { state.lastError = e?.message ?? String(e); console.error("[abs-direction] failed:", state.lastError); return null; })
    .finally(() => { state.running = false; current = null; });
  return current;
}

// ── On demand: names outside the file (off-universe Yahoo symbols) ─────────
const onDemand = new Map<string, { at: number; r: DirReading | null }>();
async function readingFor(sym: string): Promise<DirReading | null> {
  const hit = onDemand.get(sym);
  if (hit && Date.now() - hit.at < 6 * 3600_000) return hit.r;
  let r: DirReading | null = null;
  try {
    const p = readCachedPrices(sym, 2 * 86400_000) ?? (await fetchYahooPricesPaced(sym));
    const o = { dates: [] as string[], closes: [] as number[], highs: [] as number[], lows: [] as number[] };
    for (let i = 0; i < (p?.dates?.length ?? 0); i++) { const v = p.closes[i]; if (!(v > 0)) continue; o.dates.push(p.dates[i]); o.closes.push(v); o.highs.push(p.highs?.[i] ?? v); o.lows.push(p.lows?.[i] ?? v); }
    if (o.closes.length >= 300) {
      await engineOnNode(); // as the nightly worker computes it (MACD S/R's breaks on the engine)
      r = directionNow(o);
    }
  } catch { /* no prices */ }
  onDemand.set(sym, { at: Date.now(), r });
  return r;
}

const msUntil = (h: number, m: number) => {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h, m));
  if (next.getTime() <= now.getTime() + 60_000) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
};

export function registerAbsDirectionRoutes(app: Express, schedule: boolean): void {
  if (schedule) {
    const arm = (at: string, tradingOnly: boolean) => {
      const [h, m] = at.split(":").map(Number);
      const loop = () => {
        const ms = msUntil(h, m);
        state.next = [...state.next.filter((x) => !x.includes(`T${at}`)), new Date(Date.now() + ms).toISOString()].sort();
        setTimeout(() => {
          const go = !tradingOnly || isNyseTradingDay(nyClock().date);
          (go ? computeAbsDirection(`scheduled ${at} UTC`) : Promise.resolve(null)).catch(() => {}).finally(loop);
        }, ms);
      };
      loop();
    };
    arm(process.env.ABS_DIRECTION_EVENING_UTC || "22:40", true);
    arm(process.env.ABS_DIRECTION_MORNING_UTC || "09:30", false);
    const catchUp = (delay: number) => setTimeout(() => {
      const f = readAbsDirection();
      const age = f ? Date.now() - Date.parse(f.computedAt) : Infinity;
      if (age > 20 * 3600_000) computeAbsDirection("catch-up").catch(() => {});
    }, delay);
    catchUp(3 * 60_000);
    onDataModeChanged(() => catchUp(20_000));
    console.log(`[abs-direction] scheduled: 22:40 UTC trading days + 09:30 UTC daily; catch-up in 3 min if stale`);
  }

  app.get("/api/abs-direction", (_req, res) => {
    const f = readAbsDirection();
    res.json(f ?? { computedAt: null, mode: getActiveMode(), asOf: null, counts: null, record: null, rows: {} });
  });
  app.get("/api/abs-direction/state", (_req, res) => {
    const f = readAbsDirection();
    res.json({ ...state, computedAt: f?.computedAt ?? null, asOf: f?.asOf ?? null, counts: f?.counts ?? null, mode: getActiveMode() });
  });
  // Off-universe names (?s=A,B,…, at most 40): computed from Yahoo bars, cached 6 h.
  app.get("/api/abs-direction/symbols", async (req, res) => {
    const syms = String(req.query.s ?? "").split(",").map((x) => x.trim().toUpperCase()).filter(Boolean).slice(0, 40);
    const out: Record<string, AbsDirRow> = {};
    for (const s of syms) { const r = await readingFor(s); if (r) out[s] = [r.s, r.p, r.d, r.a, 0]; }
    res.json({ rows: out });
  });
  app.post("/api/abs-direction/run", (_req, res) => {
    if (state.running) return res.json({ started: false });
    void computeAbsDirection("run now");
    res.json({ started: true });
  });
}
