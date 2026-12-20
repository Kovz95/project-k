// viz's copy of the alert price database (docs/one-price-source-plan.md §3.2, step 4): every ticker's
// daily, weekly and monthly bars and its dividends, on viz's disk (BARS_DIR), kept in step with the store
// and checked against it. Step 5 part 2: with the switch on (switch.ts), the Yahoo hub answers a name the copy
// holds from it (hub.ts).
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
//   GET  /api/bars/compare/fmp    where the adjustments part, FMP's own adjusted closes as a third opinion
//   GET  /api/bars/compare/reference  each series that isn't a listing (FX, crypto, indices) against Yahoo's (part 3)
//                                 (thirdOpinion.ts), on a sample of the last comparison's names
//   GET  /api/bars/source         the switch, and how the hub's asks went since the server started
//   POST /api/bars/source?store=1 the switch on (store=0 off)
//   POST /api/bars/source?workbook=1  workbook names' prices and valuations from the store (step 6; workbook=0 off),
//                                 applied by a run of the price extension
//   POST /api/bars/source?yahoo=0 step 8 part 3: nothing asks Yahoo (yahoo=1 undoes it); needs the store and hourly
//                                 switches on
//   GET  /api/bars/periods        the one period rule (step 7) on every ticker's daily bars against its stored weekly
//                                 and monthly bars (periodsCheck.ts): counts only. 202 while it runs.
//   GET  /api/bars/kept           step 8 part 2: names the copy missed and asked the store to keep (keep.ts)
//   POST /api/bars/kept/ask?name= ask for one name now, as a reader would on a miss
import fs from "fs";
import path from "path";
import type { Express } from "express";
import { BAR_KINDS, KIND_COLUMNS, dayOf, isoOf } from "./format";
import { BarStore } from "./store";
import { checkBars, syncBars, type CheckResult, type SyncResult } from "./sync";
import { storePrices, storePricesOfSymbol } from "./read";
import { isReferenceSeries, resolveHeld, storeAnswer, sourceStats, yahooSpelling } from "./hub";
import { searchStore, seriesHits, type SearchHit } from "./search";
import { forgetIntraday, intradayFromStore, storeHourly } from "./hourly";
import { hourlyRetireStatus, retireOldHourlyStore, setStoreHourlySource, storeHourlyStats } from "../intradayPrices";
import { fmpQuotes } from "./quotes";
import type { LiveQuote } from "../liveQuotes";
import { setHourlySwitch, setSourceSwitch, setWorkbookSwitch, setYahooOffSwitch, sourceSwitch } from "./switch";
import { NO_PRICES, setYahooOffRule } from "../yahooGate";
import type { StorePriceData } from "./read";
import { compareRead, seriesAgreement, totalsOf, type ReadCompare, type ReadCompareTotals } from "./compareRead";
import { centShare, emptyCounts, exchangeOf, fmpFactor, opinionOf, sampleSpread, type Opinion, type OpinionCounts } from "./thirdOpinion";
import { addPeriodCounts, comparePeriods, emptyPeriodCounts, type PeriodCounts } from "./periodsCheck";
import { getActiveMode } from "../dataMode";
import { currentListings, listingCurrency, liveGlobalUniverse, liveGlobalUniverseSync, setUniversePricedRule } from "../universeSync";
import { HISTORY_START, fetchYahooPrices, readCachedPrices, setStoreKeeper, setStorePriceSource, yahooSymbolCandidates, type YahooPriceData } from "../yahooPrices";
import { checkYahooLedgerOnFmp, fmpCandidates, seedYahooLedger, setYahooLedger, yahooLedger, yahooLeftReport, type GuFlags } from "../yahooLedger";
import { Keeper, keepSpellings, setKeeper, type KeepCall, type KeepStatus } from "./keep";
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

/** Whether the hub answers from the copy: the switch is on and the copy has finished its first sync. */
const storeOn = (): boolean => sourceSwitch().store && !!getStore().read().cursor;

/** /api/yahoo-search with the price source switch on (part 4): the listings and series the copy holds, or null when
 *  it is off (Yahoo answers as before). */
export async function storeSearch(q: string): Promise<SearchHit[] | null> {
  if (!storeOn()) return null;
  const m = getStore().read();
  const listings = await currentListings().catch(() => null);
  if (!listings) return null;
  return searchStore(q, listings, (s) => !!m.tickers[s], seriesHits(Object.keys(m.tickers).filter(isReferenceSeries).sort()));
}

/** Whether the copy holds a Yahoo symbol (a search hit of Yahoo's): such a hit is left out of the Yahoo tail. */
export const storeHolds = (sym: string): boolean => !!resolveHeld(getStore(), sym, sym);

/** Step 8 part 1: a price symbol's Global Universe row (by its id, FactSet code or price symbol), for the ledger. */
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
const guFlagsOf = (sym: string): GuFlags | null => {
  const r = guRowOf(sym);
  if (!r) return null;
  const ticker = String(r.ticker ?? "").toUpperCase();
  return { ticker, listed: r.listed !== false, fmp: r.fmp !== false, prices: r.prices !== false, alertSymbol: r.alertSymbol ? String(r.alertSymbol) : null, held: !!resolveHeld(getStore(), ticker, sym) };
};
/** The spellings FMP may hold a ledger name under besides its own: its universe row's alert symbol, a FactSet code's
 *  alert symbols (shared/alertSymbols' one rule) and Yahoo's spellings of it. */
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

/** Step 8 part 3: Yahoo off in effect (the switch set, and the store and hourly switches on with the copy synced). */
export const yahooOffNow = (): boolean => {
  const s = sourceSwitch();
  return s.yahooOff && s.hourly && storeOn();
};

/** What a page shows for a name the copy doesn't hold while Yahoo is off: FMP has none, or not yet. */
export function noPricesWhy(r: { status: KeepStatus } | null): string {
  switch (r?.status) {
    case "pending": return "no prices yet: the store is fetching FMP's history; try again in a minute";
    case "unasked": return "no prices yet: the store couldn't ask FMP just now; try again later";
    case "held": case "kept": return "no prices yet: the copy of the store hasn't synced it; try again in a minute";
    default: return NO_PRICES;
  }
}

/** Where a job that reads daily bars itself, off the main thread, finds a name the hub would answer from the copy: the
 *  copy's folder and the store symbol, or null when the hub would ask Yahoo (the switch off, the copy not synced, a
 *  name it doesn't hold, a rate it holds the other way round). "Chart says" (server/absDirection) reads its Global
 *  names this way. */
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

/** /api/quotes/live with the price source switch on (part 4): FMP's quotes for the asked symbols the copy holds, by
 *  index (`resolved[i]`: the Yahoo symbol the route would ask), or an empty map (Yahoo answers them all). */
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
    const yahoo = readCachedPrices(ticker, COMPARE_YAHOO_AGE_MS, { yahoo: true, why: "compare" });
    if (!yahoo?.dates?.length) { noYahoo++; continue; }
    const c = compareRead(yahoo, store, since);
    if (c) rows.push({ ticker, symbol: store.symbol, ...c });
  }
  const byExchange: Record<string, ReadCompareTotals> = {};
  const groups = new Map<string, ReadCompare[]>();
  for (const r of rows) {
    const ex = exchangeOf(r.symbol);
    (groups.get(ex) ?? groups.set(ex, []).get(ex)!).push(r);
  }
  for (const [ex, g] of groups) byExchange[ex] = totalsOf(g);
  return { at: new Date().toISOString(), ms: Date.now() - t0, since, mode, listed, noYahoo, noStore, totals: totalsOf(rows), byExchange, rows };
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

interface FmpAnswer {
  at: string;
  ms: number;
  since: string;
  noKey: boolean;
  /** Names whose adjustments part by over 2%, up to 12 an exchange: which side FMP's own adjustment agrees with. */
  totals: OpinionCounts;
  byExchange: Record<string, OpinionCounts>;
  /** Names whose adjustments agree within 0.5%, 2 an exchange: FMP should agree with both. */
  control: OpinionCounts;
  rows?: Array<{ ticker: string; symbol: string; adjFmp: number | null; opinion: Opinion; control: boolean }>;
}

let fmpRunning: Promise<FmpAnswer> | null = null;
let lastFmp: FmpAnswer | null = null;
let fmpError: string | null = null;

/** FMP's dividend-adjusted close of a symbol on a day, or null (no bar, refused, down). */
async function fmpAdjClose(symbol: string, day: string, key: string): Promise<number | null> {
  const url = `https://financialmodelingprep.com/stable/historical-price-eod/dividend-adjusted?symbol=${encodeURIComponent(symbol)}&from=${day}&to=${day}&apikey=${key}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(url, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (r?.status === 429) { await new Promise((res) => setTimeout(res, 2_000 * (attempt + 1))); continue; }
    if (!r?.ok) return null;
    const j: any = await r.json().catch(() => null);
    const row = Array.isArray(j) ? j.find((x: any) => String(x?.date ?? "").slice(0, 10) === day) : null;
    return typeof row?.adjClose === "number" ? row.adjClose : null;
  }
  return null;
}

/** The third opinion (thirdOpinion.ts) on the last comparison's rows. */
async function fmpOpinions(cmp: CompareAnswer): Promise<FmpAnswer> {
  const t0 = Date.now();
  const key = process.env.FMP_API_KEY?.trim() ?? "";
  const rows = cmp.rows ?? [];
  const parted = sampleSpread(rows, (r) => Math.abs(r.adjGap) > 0.02, 12);
  const agreeing = sampleSpread(rows, (r) => Math.abs(r.adjGap) <= 0.005, 2);
  const work = [...parted.map((r) => ({ r, control: false })), ...agreeing.map((r) => ({ r, control: true }))];
  const totals = emptyCounts(), control = emptyCounts(), byExchange: Record<string, OpinionCounts> = {};
  const out: NonNullable<FmpAnswer["rows"]> = [];
  const s = getStore();
  let next = 0;
  const one = async () => {
    for (;;) {
      const i = next++;
      if (i >= work.length) return;
      const { r, control: isControl } = work[i];
      let adjFmp: number | null = null, opinion: Opinion = "none";
      const p = storePrices(s, r.ticker);
      const a = p?.dates.indexOf(r.first) ?? -1, z = p?.dates.indexOf(r.last) ?? -1;
      if (key && p && a >= 0 && z >= 0) {
        const [fa, fz] = await Promise.all([fmpAdjClose(r.symbol, r.first, key), fmpAdjClose(r.symbol, r.last, key)]);
        adjFmp = fmpFactor(fa, p.closes[a], fz, p.closes[z]);
        opinion = opinionOf(adjFmp, r.adjStore, r.adjYahoo, 0.003 + (fa && fz ? centShare(fa, fz) : 0));
      }
      const c = isControl ? control : totals;
      c.sampled++;
      c[opinion]++;
      if (!isControl) {
        const e = (byExchange[exchangeOf(r.symbol)] ??= emptyCounts());
        e.sampled++;
        e[opinion]++;
      }
      out.push({ ticker: r.ticker, symbol: r.symbol, adjFmp, opinion, control: isControl });
    }
  };
  await Promise.all([one(), one(), one(), one()]);
  return { at: new Date().toISOString(), ms: Date.now() - t0, since: cmp.since, noKey: !key, totals, byExchange, control, rows: out };
}

export function registerBarsRoutes(app: Express, schedule: boolean): void {
  setStorePriceSource((ticker, sym) => storeAnswer(getStore(), ticker, sym, listingCurrency));
  // Step 8 part 2: a name the copy misses is asked of the store, which keeps it when FMP has it (keep.ts).
  keeperInstance = new Keeper({
    file: path.join(getStore().dir, "kept.json"),
    call: keepCall,
    sync: () => run("sync"),
    holds: (symbol) => !!getStore().read().tickers[symbol],
    active: storeOn,
  });
  setKeeper(keeperInstance);
  setStoreKeeper((ticker, sym, wait) => keeperInstance!.keep(sym || ticker, keepSpellingsOf(sym || ticker), wait), (ticker, sym) => noPricesWhy(keeperInstance!.remembered(sym || ticker)));
  // Step 8 part 3: nothing asks Yahoo while its switch is set, the store and hourly switches are on and the copy has synced.
  setYahooOffRule(yahooOffNow);
  // ...and the universe's lists leave out the names the copy has no bars for (universeSync.ts).
  setUniversePricedRule(() => {
    if (!yahooOffNow()) return null;
    const held = getStore().read().tickers;
    return (sym) => !!held[sym.toUpperCase()];
  });
  // Step 8 part 1: what still reaches Yahoo, counted while the switch that would have answered it is on.
  setYahooLedger({ dir: getStore().dir, active: (use) => (use === "hourly" ? sourceSwitch().hourly && !!getStore().read().cursor : storeOn()) });
  // Step 7 part 3b: /api/intraday's 60m bars from the store while the hourly switch is on (intradayPrices.ts).
  setStoreHourlySource(async (ticker, freshFrom) => {
    if (!sourceSwitch().hourly || !getStore().read().cursor) return null;
    const r = await intradayFromStore(getStore(), ticker, freshFrom);
    if (r !== "not-kept" || !yahooOffNow() || !keeperInstance) return r;
    // Step 8 part 3, Yahoo off: a name the store doesn't keep is asked for as the daily hub asks (keep.ts), then the
    // store is asked again.
    if (!(await keeperInstance.keep(ticker, keepSpellingsOf(ticker), true))) return r;
    forgetIntraday(ticker);
    return intradayFromStore(getStore(), ticker, freshFrom);
  });
  const sourceStatus = () => {
    const m = getStore().read();
    return { ...sourceSwitch(), yahooOffNow: yahooOffNow(), synced: !!m.cursor, held: Object.keys(m.tickers).length, asks: sourceStats(), hourlyAsks: storeHourlyStats(), hourlyRetired: hourlyRetireStatus(), kept: keeperInstance?.stats() ?? null };
  };
  app.get("/api/bars/source", (_req, res) => res.json(sourceStatus()));
  // Step 8 part 1: every name Yahoo still answered since the switch, by use, and whether FMP has it (?fmp=1 asks FMP's
  // quote for the names not asked in a week, ?fmp=1&all=1 for all of them).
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
  app.get("/api/bars/yahoo-left", async (req, res) => {
    if (!yahooLedger()) return res.status(503).json({ error: "the ledger is off" });
    const fmpCheck = req.query.fmp === "1"
      ? await checkYahooLedgerOnFmp(process.env.FMP_API_KEY?.trim() ?? "", { all: req.query.all === "1", more: fmpSpellingsOf }).catch((e) => ({ error: String(e?.message ?? e) }))
      : null;
    res.json({ on: storeOn(), hourlyOn: sourceSwitch().hourly, yahooOff: yahooOffNow(), yahooOffAt: sourceSwitch().yahooOffAt, ...yahooLeftReport(yahooLedger()!, storeHolds, guFlagsOf), fmpCheck });
  });
  app.post("/api/bars/source", (req, res) => {
    const v = String(req.query.store ?? ""), w = String(req.query.workbook ?? ""), h = String(req.query.hourly ?? ""), y = String(req.query.yahoo ?? "");
    const ok = (x: string) => x === "1" || x === "0";
    if (!ok(v) && !ok(w) && !ok(h) && !ok(y)) return res.status(400).json({ error: "store=1 (on) or store=0 (off), or workbook=1 / workbook=0, or hourly=1 / hourly=0, or yahoo=0 (off) / yahoo=1" });
    if (y === "0" && !(sourceSwitch().store && sourceSwitch().hourly)) return res.status(409).json({ error: "Yahoo can go off only with the store and hourly switches on" });
    if (ok(y)) {
      setYahooOffSwitch(y === "0");
      log(`Yahoo ${y === "0" ? "off: nothing asks Yahoo; a name the store can't keep has no prices" : "on: names the store doesn't hold get Yahoo"}`);
    }
    if (ok(h)) {
      setHourlySwitch(h === "1");
      log(`hourly switch ${h === "1" ? "on: /api/intraday answers 60m bars of every name the alert store keeps from it, Yahoo the rest" : "off: Yahoo answers every name's 60m bars"}`);
    }
    if (ok(v)) {
      setSourceSwitch(v === "1");
      log(`price source switch ${v === "1" ? "on: the hub answers held names from the copy" : "off: Yahoo answers"}`);
    }
    if (ok(w)) {
      setWorkbookSwitch(w === "1");
      log(`workbook prices switch ${w === "1" ? "on: workbook names that pass their check are rebuilt on the store's prices" : "off: workbook names keep the workbook's prices"}`);
      // The price extension applies it (its fingerprint carries the switch, so this run rebuilds).
      void import("../priceExtension").then((pe) => pe.runPriceExtension().catch(() => {}));
    }
    res.json(sourceStatus());
  });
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
  // The third opinion on the last comparison of that span (run that first): 409 without one, 202 while it runs.
  app.get("/api/bars/compare/fmp", (req, res) => {
    const since = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.since ?? "")) ? String(req.query.since) : "2010-01-01";
    if (lastFmp && lastFmp.since === since && Date.now() - Date.parse(lastFmp.at) < 30 * 60_000) {
      const { rows, ...counts } = lastFmp;
      return res.json(req.query.names === "1" ? { ...counts, rows } : counts);
    }
    if (fmpRunning) return res.status(202).json({ running: true, error: fmpError });
    if (!lastCompare || lastCompare.since !== since) return res.status(409).json({ error: `compare from ${since} first` });
    fmpError = null;
    fmpRunning = fmpOpinions(lastCompare)
      .then((a) => (lastFmp = a))
      .catch((e) => { fmpError = e?.message ?? String(e); throw e; })
      .finally(() => { fmpRunning = null; });
    fmpRunning.catch(() => {});
    res.status(202).json({ started: since });
  });
  // Part 3: each series the worker keeps that isn't a listing (FX rates, crypto, indices) against Yahoo's own, asked
  // under Yahoo's spelling (its cache, else one download), on the days both hold from 2010, and since 2021 both on
  // the same day and against the store's day before (FX: Yahoo dates its bars a day after FMP). Public symbols only.
  app.get("/api/bars/compare/reference", async (_req, res) => {
    const s = getStore();
    const rows: Array<Record<string, unknown>> = [];
    for (const symbol of Object.keys(s.read().tickers).filter(isReferenceSeries).sort()) {
      const ysym = yahooSpelling(symbol);
      const store = storePricesOfSymbol(s, symbol, ysym);
      if (!store) { rows.push({ series: symbol, yahoo: ysym, note: "no bars" }); continue; }
      let yahoo: YahooPriceData | null = null;
      try { yahoo = await fetchYahooPrices(ysym, false, { yahoo: true, why: "compare" }); } catch { /* counted as no Yahoo */ }
      const c = yahoo?.dates?.length ? compareRead(yahoo, store, HISTORY_START) : null;
      rows.push({ series: symbol, yahoo: ysym, first: store.dates[0], last: store.dates[store.dates.length - 1], yahooLast: yahoo?.dates?.[yahoo.dates.length - 1] ?? null,
        ...(c ? { shared: c.shared, over1: c.over1, over01: c.over01, onlyYahoo: c.onlyYahoo, onlyStore: c.onlyStore,
          sameDay: seriesAgreement(yahoo!, store, "2021-01-01", 0), dayBefore: seriesAgreement(yahoo!, store, "2021-01-01", 1) }
          : { note: yahoo?.dates?.length ? "no shared day" : "no Yahoo" }) });
    }
    res.json({ at: new Date().toISOString(), rows });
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
  // Step 7 part 3d: once the store answers hourly bars, viz's own FMP hourly files go (counts in /api/bars/source).
  setTimeout(() => {
    // Step 8 part 1: the names Yahoo answered before the ledger kept count, once, from the cache files written since.
    const sw = sourceSwitch();
    const seeded = seedYahooLedger({
      dailyDir: path.join(process.cwd(), "data", "yahoo-cache"),
      hourlyDir: path.join(process.cwd(), "data", "intraday-store"),
      dailySince: storeOn() && sw.at ? Date.parse(sw.at) : null,
      hourlySince: sw.hourly && sw.hourlyAt ? Date.parse(sw.hourlyAt) : null,
      holds: storeHolds,
    });
    if (seeded) log(`Yahoo ledger seeded: ${seeded.daily} daily and ${seeded.hourly} hourly name(s) Yahoo answered since the switches went on`);
    if (!sourceSwitch().hourly) return;
    void retireOldHourlyStore().then((r) => log(`old hourly store retired: ${r.fmpDeleted} FMP file(s) and ${r.otherDeleted} other(s) deleted (${Math.round(r.bytesFreed / 1e6)} MB), ${r.yahooKept} Yahoo file(s) kept, ${r.legacyDeleted} legacy file(s), ${r.errors} error(s)`));
  }, 60_000);
  const syncLoop = (ms: number) => setTimeout(() => { void run("sync").finally(() => syncLoop(SYNC_EVERY_MS)); }, ms);
  syncLoop(FIRST_SYNC_MS);
  const checkLoop = () => setTimeout(() => { void run("check").finally(checkLoop); }, msUntilCheck());
  checkLoop();
  log(`copy of the alert price database in ${getStore().dir}: sync every ${SYNC_EVERY_MS / 60_000} min, check Saturdays ${CHECK_UTC.h}:00 UTC`);
}
