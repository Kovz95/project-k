// viz's copy of the alert price database (docs/one-price-source-plan.md §3.2, step 4): every ticker's
// daily, weekly and monthly bars and its dividends, on viz's disk (BARS_DIR), kept in step with the store
// and checked against it. Every daily price in viz comes from it, through the hub (hub.ts, installed in
// server/yahooPrices.ts), and every hourly one from the store behind it (hourly.ts); a name it misses is asked of
// the store (keep.ts). Since step 8 part 3b nothing else answers: Yahoo is gone.
//
// Production (or BARS_MIRROR=1): a sync every 15 minutes (the first, with an empty copy, reads everything:
// ~57M rows), and a full check every Saturday at 12:00 UTC and after a first sync, which reads again
// whole any ticker that differs. Elsewhere the routes answer, but no reader is installed: every name has no prices.
//   GET  /api/bars/status         what is held, the last sync and check
//   GET  /api/bars/name/:ticker   one ticker's rows per kind: count, first and last day, the last row
//   POST /api/bars/sync           sync now
//   POST /api/bars/check          check now (?repair=0 only counts)
//   GET  /api/bars/prices/:ticker a viz ticker's store prices, as the daily readers take them (read.ts; step 5)
//   GET  /api/bars/source         the workbook switch, how the hub's asks went since the server started, and the
//                                 Yahoo files retired (retireYahoo.ts)
//   POST /api/bars/source?workbook=1  workbook names' prices and valuations from the store (step 6; workbook=0 off),
//                                 applied by a run of the price extension
//   GET  /api/bars/periods        the one period rule (step 7) on every ticker's daily bars against its stored weekly
//                                 and monthly bars (periodsCheck.ts): counts only. 202 while it runs.
//   GET  /api/bars/kept           step 8 part 2: names the copy missed and asked the store to keep (keep.ts)
//   POST /api/bars/kept/ask?name= ask for one name now, as a reader would on a miss
//   GET  /api/bars/hourly/:ticker a name's hourly candles from the store (hourly.ts)
import fs from "fs";
import path from "path";
import type { Express } from "express";
import { BAR_KINDS, KIND_COLUMNS, dayOf, isoOf } from "./format";
import { BarStore } from "./store";
import { checkBars, syncBars, type CheckResult, type SyncResult } from "./sync";
import { storePrices, storeSymbolOf } from "./read";
import { isReferenceSeries, resolveHeld, storeAnswer, sourceStats } from "./hub";
import { searchStore, seriesHits, type SearchHit } from "./search";
import { forgetIntraday, intradayFromStore, storeHourly } from "./hourly";
import { setStoreHourlySource, storeHourlyStats } from "../intradayPrices";
import { fmpQuotes, type LiveQuote } from "./quotes";
import { setWorkbookSwitch, sourceSwitch } from "./switch";
import { retireYahooFiles, yahooRetireStatus } from "./retireYahoo";
import type { StorePriceData } from "./read";
import { addPeriodCounts, comparePeriods, emptyPeriodCounts, exchangeOf, type PeriodCounts } from "./periodsCheck";
import { getActiveMode } from "../dataMode";
import { currentListings, listingCurrency, liveGlobalUniverseSync, setUniversePricedRule } from "../universeSync";
import { NO_PRICES, setStoreKeeper, setStorePriceSource, yahooSymbolCandidates } from "../yahooPrices";
import { Keeper, fmpCandidates, keepSpellings, setKeeper, type KeepCall, type KeepStatus } from "./keep";
import { priceSymbolOf } from "../../shared/priceSymbol";
import { fdsToAlertSymbols } from "../../shared/alertSymbols";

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

/** Whether the hub answers from the copy: it has finished its first sync. */
const storeOn = (): boolean => !!getStore().read().cursor;

/** /api/yahoo-search (part 4): the listings and series the copy holds, or null before its first sync. */
export async function storeSearch(q: string): Promise<SearchHit[] | null> {
  if (!storeOn()) return null;
  const m = getStore().read();
  const listings = await currentListings().catch(() => null);
  if (!listings) return null;
  return searchStore(q, listings, (s) => !!m.tickers[s], seriesHits(Object.keys(m.tickers).filter(isReferenceSeries).sort()));
}

/** Whether the copy holds a name (a search hit of FMP's): such a hit is left out of FMP's tail. */
export const storeHolds = (sym: string): boolean => !!resolveHeld(getStore(), sym, sym);

/** A price symbol's Global Universe row (by its id, FactSet code or price symbol), for its FMP spellings. */
let guIndex: { of: unknown; map: Map<string, any> } | null = null;
function guRowOf(sym: string): any | null {
  const live = liveGlobalUniverseSync(getActiveMode());
  if (!live) return null;
  if (guIndex?.of !== live) {
    const map = new Map<string, any>();
    for (const r of live.records as any[]) {
      for (const k of [r.ticker, r.fdsTicker, priceSymbolOf(r)]) if (k && !map.has(String(k).toUpperCase())) map.set(String(k).toUpperCase(), r);
    }
    guIndex = { of: live, map };
  }
  return guIndex.map.get(sym.trim().toUpperCase()) ?? null;
}
/** The spellings FMP may hold a name under besides its own: its universe row's alert symbol, a FactSet code's alert
 *  symbols (shared/alertSymbols' one rule) and Charts' spellings of it. */
const fmpSpellingsOf = (sym: string): string[] => {
  const r = guRowOf(sym);
  const fds = /-[A-Z]{2}$/.test(sym) ? sym : String(r?.fdsTicker ?? "");
  return [r?.alertSymbol, ...(fds ? fdsToAlertSymbols(fds) : []), ...yahooSymbolCandidates(sym)].filter((x): x is string => !!x);
};

/** Step 8 part 2: the FMP spellings a name the copy missed is asked of the store under (keep.ts): its universe row's,
 *  each as FMP spells it, then its own. */
const keepSpellingsOf = (sym: string): string[] => {
  const s = sym.trim().toUpperCase();
  const isFx = /=X$/.test(s);
  return keepSpellings(fmpCandidates(s), isFx ? [] : fmpSpellingsOf(s).flatMap(fmpCandidates), isFx);
};

/** PriceService.KeepDailyBars. */
const keepCall: KeepCall = async (asks, waitSeconds) => {
  const { priceClient } = await import("../stockAlerts/channel");
  const res = await priceClient.keepDailyBars({ asks, waitSeconds }, { signal: AbortSignal.timeout((waitSeconds + 30) * 1000) });
  return res.answers.map((a) => ({
    name: a.name, status: a.status as KeepStatus,
    ...(a.symbol ? { symbol: a.symbol } : {}), ...(a.exchange ? { exchange: a.exchange } : {}), ...(a.reason ? { reason: a.reason } : {}),
  }));
};

let keeperInstance: Keeper | null = null;

/** What a page shows for a name the copy doesn't hold: FMP has none, or not yet. */
export function noPricesWhy(r: { status: KeepStatus } | null, synced = true): string {
  if (!synced) return "no prices yet: the copy of the alert price store hasn't finished its first sync; try again in a few minutes";
  switch (r?.status) {
    case "pending": return "no prices yet: the store is fetching FMP's history; try again in a minute";
    case "unasked": return "no prices yet: the store couldn't ask FMP just now; try again later";
    case "held": case "kept": return "no prices yet: the copy of the store hasn't synced it; try again in a minute";
    default: return NO_PRICES;
  }
}

/** Where a job that reads daily bars itself, off the main thread, finds a name the hub would answer from the copy: the
 *  copy's folder and the store symbol, or null (the copy not synced, a name it doesn't hold, a rate it holds the other
 *  way round: the job asks the hub). "Chart says" (server/absDirection) reads its Global names this way. */
export function storeDailySymbol(ticker: string, sym: string): { dir: string; symbol: string } | null {
  if (!storeOn()) return null;
  const where = resolveHeld(getStore(), ticker, sym);
  return where && !where.invert ? { dir: getStore().dir, symbol: where.symbol } : null;
}

/** The store's daily bars for workbook names (step 6, server/workbookPrices.ts), by ticker: null where the copy
 *  doesn't hold the name. `synced` is false until the copy's first sync has finished (then nothing is read). */
export function workbookStoreBars(tickers: string[]): { synced: boolean; bars: Map<string, StorePriceData | null> } {
  const s = getStore();
  const bars = new Map<string, StorePriceData | null>();
  if (!s.read().cursor) return { synced: false, bars };
  for (const t of tickers) {
    try { bars.set(t, storePrices(s, t)); } catch { bars.set(t, null); }
  }
  return { synced: true, bars };
}

/** The store symbol of each workbook name, as `workbookStoreBars` finds it but without reading bars (the valuation
 *  conditions' key list, server/stockAlerts/vizActions/valuation-actions.ts): null where the copy doesn't hold the
 *  name. `synced` is false until the copy's first sync has finished (then nothing is looked up). */
export function workbookStoreSymbols(tickers: string[]): { synced: boolean; symbols: Map<string, string | null> } {
  const s = getStore();
  const symbols = new Map<string, string | null>();
  if (!s.read().cursor) return { synced: false, symbols };
  for (const t of tickers) {
    try { symbols.set(t, storeSymbolOf(s, t)); } catch { symbols.set(t, null); }
  }
  return { synced: true, symbols };
}

/** /api/quotes/live (part 4): FMP's quotes for the asked symbols the copy holds, by index (`resolved[i]`: the
 *  symbol the hub resolved it to); the rest have no quote. Empty before the copy's first sync or without a key. */
export async function storeQuotes(asked: string[], resolved: string[]): Promise<Map<number, LiveQuote>> {
  const key = process.env.FMP_API_KEY?.trim() ?? "";
  if (!storeOn() || !key) return new Map();
  const s = getStore();
  const held = asked.map((t, i) => resolveHeld(s, t, resolved[i] ?? t));
  const { getMarketHolidays } = await import("../marketHolidays");
  const holidays = await getMarketHolidays().then((h) => h.exchanges).catch(() => undefined);
  return fmpQuotes(asked, held, (h) => h.currency ?? listingCurrency(h.symbol) ?? null, key, { holidays });
}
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

interface PeriodsAnswer {
  at: string;
  ms: number;
  tickers: number;
  noDaily: number;
  weekly: PeriodCounts;
  monthly: PeriodCounts;
  /** Tickers with any stored bar the rule doesn't give. */
  tickersDiffer: { weekly: number; monthly: number };
  /** Differing bars by the symbol's exchange suffix ("US" for none). */
  byExchange: Record<string, { tickers: number; weeklyDiffer: number; monthlyDiffer: number }>;
  /** Whether the alert database's listings were read (else every ticker counts as unlisted). */
  listingsRead: boolean;
  /** Tickers in each kind's groups: with differing bars, with stored bars that have no daily bar (after their first
   *  daily bar's period), exactly one finished rule period after the newest stored bar (not yet written: the one
   *  forming is counted apart), more than one (behind). */
  groups: Record<"weekly" | "monthly", Record<"differ" | "storeOnly" | "afterOne" | "behind", TickerGroup>>;
}

/** Counts of a group of tickers: listed in the alert database or not, with no stored bars of the kind, the month of
 *  their newest stored bar and of their last daily bar, and their exchange suffixes. */
interface TickerGroup {
  tickers: number;
  listed: number;
  noneStored: number;
  newestStored: Record<string, number>;
  lastDaily: Record<string, number>;
  exchanges: Record<string, number>;
}

const emptyGroup = (): TickerGroup => ({ tickers: 0, listed: 0, noneStored: 0, newestStored: {}, lastDaily: {}, exchanges: {} });
const emptyGroups = () => ({ differ: emptyGroup(), storeOnly: emptyGroup(), afterOne: emptyGroup(), behind: emptyGroup() });
function countIn(g: TickerGroup, ticker: string, listed: boolean, stored: { days: Int32Array } | null, lastDaily: number): void {
  const add = (m: Record<string, number>, k: string) => { m[k] = (m[k] ?? 0) + 1; };
  g.tickers++;
  if (listed) g.listed++;
  if (!stored?.days.length) { g.noneStored++; add(g.newestStored, "none"); }
  else add(g.newestStored, isoOf(stored.days[stored.days.length - 1]).slice(0, 7));
  add(g.lastDaily, isoOf(lastDaily).slice(0, 7));
  add(g.exchanges, exchangeOf(ticker));
}

let periodsRunning: Promise<PeriodsAnswer> | null = null;
let lastPeriods: PeriodsAnswer | null = null;
let periodsError: string | null = null;

/** Every ticker the copy holds: the one period rule on its daily bars against its stored weekly and monthly bars. */
async function checkAllPeriods(): Promise<PeriodsAnswer> {
  const t0 = Date.now(), s = getStore();
  const listings = await currentListings().catch(() => null);
  const listed = new Set((listings ?? []).map((l) => l.symbol.toUpperCase()));
  const groups = { weekly: emptyGroups(), monthly: emptyGroups() };
  const weekly = emptyPeriodCounts(), monthly = emptyPeriodCounts();
  const tickersDiffer = { weekly: 0, monthly: 0 };
  const byExchange: PeriodsAnswer["byExchange"] = {};
  let tickers = 0, noDaily = 0, k = 0;
  const today = dayOf(new Date().toISOString().slice(0, 10));
  for (const ticker of Object.keys(s.read().tickers)) {
    // Yield now and then: 36,000 files are read here, and the server keeps answering meanwhile.
    if (++k % 20 === 0) await new Promise<void>((res) => setImmediate(res));
    tickers++;
    const daily = s.series(ticker, "daily");
    if (!daily?.days.length) { noDaily++; continue; }
    const storedW = s.series(ticker, "weekly"), storedM = s.series(ticker, "monthly");
    const w = comparePeriods(daily, storedW, "weekly", today);
    const m = comparePeriods(daily, storedM, "monthly", today);
    const lastDaily = daily.days[daily.days.length - 1], isListed = listed.has(ticker.toUpperCase());
    for (const [kind, c, stored] of [["weekly", w, storedW], ["monthly", m, storedM]] as const) {
      const g = groups[kind];
      if (c.differ) countIn(g.differ, ticker, isListed, stored, lastDaily);
      if (c.storeOnly) countIn(g.storeOnly, ticker, isListed, stored, lastDaily);
      if (c.ruleOnlyAfter === 1) countIn(g.afterOne, ticker, isListed, stored, lastDaily);
      if (c.ruleOnlyAfter > 1) countIn(g.behind, ticker, isListed, stored, lastDaily);
    }
    addPeriodCounts(weekly, w);
    addPeriodCounts(monthly, m);
    if (w.differ) tickersDiffer.weekly++;
    if (m.differ) tickersDiffer.monthly++;
    const ex = (byExchange[exchangeOf(ticker)] ??= { tickers: 0, weeklyDiffer: 0, monthlyDiffer: 0 });
    ex.tickers++;
    ex.weeklyDiffer += w.differ;
    ex.monthlyDiffer += m.differ;
  }
  return { at: new Date().toISOString(), ms: Date.now() - t0, tickers, noDaily, weekly, monthly, tickersDiffer, byExchange, listingsRead: !!listings?.length, groups };
}

export function registerBarsRoutes(app: Express, schedule: boolean): void {
  // Step 8 part 2: a name the copy misses is asked of the store, which keeps it when FMP has it (keep.ts).
  keeperInstance = new Keeper({
    file: path.join(getStore().dir, "kept.json"),
    call: keepCall,
    sync: () => run("sync"),
    holds: (symbol) => !!getStore().read().tickers[symbol],
    active: storeOn,
  });
  setKeeper(keeperInstance);
  // The readers: only where the copy runs (production, or BARS_MIRROR=1). Elsewhere none is installed, and every
  // name has no prices (server/yahooPrices.ts and intradayPrices.ts say why).
  if (schedule) {
    setStorePriceSource((ticker, sym, since) => storeAnswer(getStore(), ticker, sym, listingCurrency, since));
    setStoreKeeper(
      (ticker, sym, wait) => keeperInstance!.keep(sym || ticker, keepSpellingsOf(sym || ticker), wait),
      (ticker, sym) => noPricesWhy(keeperInstance!.remembered(sym || ticker), storeOn()),
    );
    // /api/intraday's 60m bars from the store (step 7 part 3b, intradayPrices.ts). A name the store doesn't keep is
    // asked for as the daily hub asks (keep.ts), then the store is asked again.
    setStoreHourlySource(async (ticker, freshFrom) => {
      if (!storeOn()) return null;
      const r = await intradayFromStore(getStore(), ticker, freshFrom);
      if (r !== "not-kept" || !keeperInstance) return r;
      if (!(await keeperInstance.keep(ticker, keepSpellingsOf(ticker), true))) return r;
      forgetIntraday(ticker);
      return intradayFromStore(getStore(), ticker, freshFrom);
    });
  }
  // The universe's lists leave out the names the copy has no bars for, once it has synced (universeSync.ts); before,
  // the file is in charge.
  setUniversePricedRule(() => {
    if (!storeOn()) return null;
    const held = getStore().read().tickers;
    return (sym) => !!held[sym.toUpperCase()];
  });
  const sourceStatus = () => {
    const m = getStore().read();
    return { ...sourceSwitch(), readers: schedule, synced: !!m.cursor, held: Object.keys(m.tickers).length, asks: sourceStats(), hourlyAsks: storeHourlyStats(), yahooRetired: yahooRetireStatus(), kept: keeperInstance?.stats() ?? null };
  };
  app.get("/api/bars/source", (_req, res) => res.json(sourceStatus()));
  // Step 8 part 2: names the copy missed and asked the store to keep (keep.ts): counts, and each name remembered.
  app.get("/api/bars/kept", (_req, res) => {
    res.json({ on: storeOn(), ...(keeperInstance?.stats() ?? {}), names: keeperInstance?.list() ?? [] });
  });
  // Asks for one name now, as a reader would on a miss, and says whether the hub answers it from the copy after.
  app.post("/api/bars/kept/ask", async (req, res) => {
    const name = String(req.query.name ?? "").trim().toUpperCase();
    if (!name || name.length > 32 || !keeperInstance) return res.status(400).json({ error: "name is required" });
    const t0 = Date.now();
    const held = await keeperInstance.keep(name, keepSpellingsOf(name), true);
    const answer = storeAnswer(getStore(), name, name, listingCurrency);
    res.json({ name, on: storeOn(), held, ms: Date.now() - t0, remembered: keeperInstance.remembered(name), spellings: keepSpellingsOf(name),
      answers: !!answer, days: answer?.dates?.length ?? 0, first: answer?.dates?.[0] ?? null, last: answer?.dates?.at(-1) ?? null });
  });
  app.post("/api/bars/source", (req, res) => {
    const w = String(req.query.workbook ?? "");
    for (const gone of ["store", "hourly", "yahoo"]) {
      if (req.query[gone] !== undefined) return res.status(400).json({ error: `the ${gone} switch went in one price source step 8 part 3b: the store answers every name, and nothing asks Yahoo` });
    }
    if (w !== "1" && w !== "0") return res.status(400).json({ error: "workbook=1 (on) or workbook=0 (off)" });
    setWorkbookSwitch(w === "1");
    log(`workbook prices switch ${w === "1" ? "on: workbook names that pass their check are rebuilt on the store's prices" : "off: workbook names keep the workbook's prices"}`);
    // The price extension applies it (its fingerprint carries the switch, so this run rebuilds).
    void import("../priceExtension").then((pe) => pe.runPriceExtension().catch(() => {}));
    res.json(sourceStatus());
  });
  app.get("/api/bars/prices/:ticker", (req, res) => {
    const p = storePrices(getStore(), String(req.params.ticker));
    if (!p) return res.status(404).json({ error: "the copy of the store doesn't hold this name" });
    res.json(p);
  });
  // The one period rule against the store's weeks and months (step 7): the last answer when under 30 minutes old,
  // else starts one (202) and the caller asks again. One runs at a time.
  app.get("/api/bars/periods", (_req, res) => {
    if (lastPeriods && Date.now() - Date.parse(lastPeriods.at) < 30 * 60_000) return res.json(lastPeriods);
    if (periodsRunning) return res.status(202).json({ running: true });
    // The last run failed: say so once; the next ask starts again.
    if (periodsError) { const error = periodsError; periodsError = null; return res.status(500).json({ error }); }
    if (!getStore().read().cursor) return res.status(409).json({ error: "the copy hasn't finished its first sync" });
    periodsRunning = checkAllPeriods()
      .then((a) => (lastPeriods = a))
      .catch((e) => { periodsError = e?.message ?? String(e); throw e; })
      .finally(() => { periodsRunning = null; });
    periodsRunning.catch(() => {});
    res.status(202).json({ started: true });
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
  // Step 7 part 3: a name's hourly candles from the store (hourly.ts), filled from FMP the first time it is asked
  // for. ?since= and ?fresh= take epoch ms or an ISO time; ?forming=1 adds the candle still forming.
  app.get("/api/bars/hourly/:ticker", async (req, res) => {
    const time = (x: unknown): Date | undefined => {
      const s = String(x ?? "");
      if (!s) return undefined;
      const d = new Date(/^\d+$/.test(s) ? Number(s) : s);
      return Number.isNaN(d.getTime()) ? undefined : d;
    };
    try {
      const a = await storeHourly(getStore(), String(req.params.ticker), {
        since: time(req.query.since), freshFrom: time(req.query.fresh), forming: req.query.forming === "1",
      });
      if (!a) return res.status(404).json({ error: "the store doesn't keep this name" });
      res.json(a);
    } catch (e) {
      res.status(502).json({ error: (e as Error).message });
    }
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
  // Step 8 part 3b: Yahoo's files go, once (counts in /api/bars/source).
  setTimeout(() => {
    void retireYahooFiles().then((r) => log(`Yahoo's files retired: ${Object.entries(r.folders).map(([f, c]) => `${f} ${c.files}`).join(", ")} file(s) (${Math.round(r.bytes / 1e6)} MB), ${r.errors} error(s)`));
  }, 60_000);
  const syncLoop = (ms: number) => setTimeout(() => { void run("sync").finally(() => syncLoop(SYNC_EVERY_MS)); }, ms);
  syncLoop(FIRST_SYNC_MS);
  const checkLoop = () => setTimeout(() => { void run("check").finally(checkLoop); }, msUntilCheck());
  checkLoop();
  log(`copy of the alert price database in ${getStore().dir}: sync every ${SYNC_EVERY_MS / 60_000} min, check Saturdays ${CHECK_UTC.h}:00 UTC`);
}
