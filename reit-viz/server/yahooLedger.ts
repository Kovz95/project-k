// What still reaches Yahoo (docs/one-price-source-plan.md step 8 part 1). With the price source switch on, the copy of
// the alert store answers every name it holds (server/bars/hub.ts) and the alert store every name's hourly bars it keeps
// (server/bars/hourly.ts). This ledger keeps every name Yahoo still answered since, by use (daily bars, hourly bars,
// live quotes), the calls that ask Yahoo itself and why, the searches Yahoo still added hits to, and whether FMP has
// each name under one of its spellings: the names Yahoo's removal would cost, known before it goes.
//
// Kept in BARS_DIR/yahoo-left.json (server/bars installs it, `setYahooLedger`); a use counts only while its switch is on.
// Data Management lists it (GET /api/bars/yahoo-left), and `verify-prod.yml what=bars action=yahoo-left` counts it.
import fs from "node:fs";
import path from "node:path";
import { toAlertTicker } from "../shared/alertSymbols";

/** What Yahoo answered for a name: its daily bars (the hub, or a reader of the Yahoo cache files), its hourly bars
 *  (/api/intraday), or a live quote (/api/quotes/live). */
export type YahooUse = "daily" | "hourly" | "quote";
/** Why a caller asked Yahoo itself, skipping the store: the price extension (workbook closes), ADV (a listing without
 *  a quote currency), the store's comparisons with Yahoo, Data Management's Yahoo repair, or another caller. */
export type YahooWhy = "extension" | "adv-currency" | "compare" | "repair" | "other";
export const YAHOO_WHYS: readonly YahooWhy[] = ["extension", "adv-currency", "compare", "repair", "other"];

export interface YahooName {
  daily?: number;
  hourly?: number;
  quote?: number;
  first: string;
  last: string;
  /** Found from a Yahoo cache file written while the switch was on, before the ledger kept count. */
  seeded?: true;
  /** FMP's answer: the spelling FMP quotes it under (null: none of them), FMP's name for it, when asked. */
  fmp?: { symbol: string | null; name?: string; exchange?: string; at: string };
}

export interface YahooLedgerFile {
  since: string;
  names: Record<string, YahooName>;
  forced: Partial<Record<YahooWhy, { asks: number; names: string[] }>>;
  searches: { asked: number; withYahooHits: number };
  seeded?: { at: string; daily: number; hourly: number };
}

interface LedgerConfig {
  dir: string;
  /** Whether a use counts: daily, quote, search and forced asks while the price source switch is on, hourly while
   *  the hourly switch is. */
  active: (use: YahooUse | "search" | "forced") => boolean;
}

const FILE = "yahoo-left.json";
const SAVE_AFTER_MS = 30_000;
const FORCED_NAMES_MAX = 500;

let config: LedgerConfig | null = null;
let ledger: YahooLedgerFile | null = null;
let saveTimer: NodeJS.Timeout | null = null;

const empty = (): YahooLedgerFile => ({ since: new Date().toISOString(), names: {}, forced: {}, searches: { asked: 0, withYahooHits: 0 } });

/** Where the ledger is kept and when a use counts; null turns it off (nothing is noted). */
export function setYahooLedger(c: LedgerConfig | null): void {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  config = c;
  ledger = null;
}

function load(): YahooLedgerFile {
  if (ledger) return ledger;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(config!.dir, FILE), "utf8"));
    ledger = { ...empty(), ...j, names: j?.names ?? {}, forced: j?.forced ?? {}, searches: { asked: 0, withYahooHits: 0, ...(j?.searches ?? {}) } };
  } catch {
    ledger = empty();
  }
  return ledger!;
}

/** Writes the ledger now (a pending save, a test). */
export function flushYahooLedger(): void {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (!config || !ledger) return;
  try {
    fs.mkdirSync(config.dir, { recursive: true });
    const fp = path.join(config.dir, FILE);
    fs.writeFileSync(`${fp}.tmp`, JSON.stringify(ledger));
    fs.renameSync(`${fp}.tmp`, fp);
  } catch { /* kept in memory; the next save tries again */ }
}

function changed(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(flushYahooLedger, SAVE_AFTER_MS);
  saveTimer.unref?.();
}

const key = (ticker: string) => ticker.trim().toUpperCase();

/** Yahoo answered `use` for a name (its Yahoo spelling). */
export function noteYahoo(use: YahooUse, ticker: string): void {
  const t = key(ticker);
  if (!t || !config?.active(use)) return;
  const l = load();
  const now = new Date().toISOString();
  const e = (l.names[t] ??= { first: now, last: now });
  e[use] = (e[use] ?? 0) + 1;
  e.last = now;
  changed();
}

/** A caller asked Yahoo itself for a name, and why. */
export function noteYahooForced(why: YahooWhy, ticker: string): void {
  const t = key(ticker);
  if (!t || !config?.active("forced")) return;
  const f = (load().forced[why] ??= { asks: 0, names: [] });
  f.asks++;
  if (!f.names.includes(t) && f.names.length < FORCED_NAMES_MAX) f.names.push(t);
  changed();
}

/** A search: whether Yahoo added hits to the store's. */
export function noteYahooSearch(withYahooHits: boolean): void {
  if (!config?.active("search")) return;
  const s = load().searches;
  s.asked++;
  if (withYahooHits) s.withYahooHits++;
  changed();
}

/** The ledger as kept. */
export function yahooLedger(): YahooLedgerFile | null {
  return config ? structuredClone(load()) : null;
}

/** Once: the names Yahoo answered while the switch was on but before the ledger kept count, from the cache files
 *  written since (a file isn't written for a name the store answers). `holds` says whether the store holds a name
 *  now: those are left out (a caller that asks Yahoo itself, the price extension, writes theirs). */
export function seedYahooLedger(o: {
  dailyDir: string;
  hourlyDir: string;
  dailySince: number | null;
  hourlySince: number | null;
  holds: (sym: string) => boolean;
}): { daily: number; hourly: number } | null {
  if (!config) return null;
  const l = load();
  if (l.seeded) return null;
  const add = (dir: string, since: number | null, use: YahooUse, nameOf: (f: string) => string | null) => {
    if (since === null) return 0;
    let n = 0;
    let files: string[] = [];
    try { files = fs.readdirSync(dir); } catch { return 0; }
    for (const f of files) {
      const t = nameOf(f);
      if (!t) continue;
      let mtime = 0;
      try { mtime = fs.statSync(path.join(dir, f)).mtimeMs; } catch { continue; }
      if (mtime < since || o.holds(t)) continue;
      const at = new Date(mtime).toISOString();
      const e = (l.names[key(t)] ??= { first: at, last: at, seeded: true });
      e[use] = e[use] ?? 0;
      if (at < e.first) e.first = at;
      if (at > e.last) e.last = at;
      n++;
    }
    return n;
  };
  const daily = add(o.dailyDir, o.dailySince, "daily", (f) => (f.endsWith(".json") && !f.startsWith("_") ? f.slice(0, -5) : null));
  const hourly = add(o.hourlyDir, o.hourlySince, "hourly", (f) => (f.endsWith("-60m.json") ? f.slice(0, -9) : null));
  l.seeded = { at: new Date().toISOString(), daily, hourly };
  flushYahooLedger();
  return { daily, hourly };
}

export type YahooKind = "index" | "future" | "fx" | "crypto" | "listing";

/** What kind of series a Yahoo symbol is. */
export function yahooKind(sym: string): YahooKind {
  const s = key(sym);
  if (s.startsWith("^")) return "index";
  if (s.endsWith("=F")) return "future";
  if (s.endsWith("=X")) return "fx";
  if (/^[A-Z0-9]{2,6}-USD$/.test(s)) return "crypto";
  return "listing";
}

/** The spellings FMP may quote a Yahoo symbol under, most likely first: an index as it is (`^FTSE`), a future as its
 *  commodity against the dollar (`GC=F` → `GCUSD`), an FX rate either way round, a crypto without its dash, a listing
 *  as the alert database spells it (shared/alertSymbols.ts) and as it is. */
export function fmpCandidates(sym: string): string[] {
  const s = key(sym);
  let m: RegExpExecArray | null;
  if ((m = /^([A-Z]{3})([A-Z]{3})=X$/.exec(s))) return [m[1] + m[2], m[2] + m[1]];
  if ((m = /^([A-Z]{3})=X$/.exec(s))) return [`USD${m[1]}`, `${m[1]}USD`];
  if ((m = /^([A-Z0-9]+)=F$/.exec(s))) return [`${m[1]}USD`];
  if ((m = /^([A-Z0-9]{2,6})-USD$/.exec(s))) return [`${m[1]}USD`];
  return [...new Set([toAlertTicker(s), s])];
}

const FMP_BATCH = 100;
const FMP_RECHECK_MS = 7 * 24 * 3600_000;

/** Asks FMP's batch quote whether it has each name the ledger lists (not asked in the last week, or `all`), under
 *  its spellings: `more`'s first (a universe row's alert symbol, a FactSet code's FMP and Yahoo spellings), then
 *  fmpCandidates'. Returns how many were asked; a batch FMP refuses leaves its names unasked. */
export async function checkYahooLedgerOnFmp(
  apiKey: string,
  opts: { fetchFn?: typeof fetch; all?: boolean; now?: number; more?: (sym: string) => string[] } = {},
): Promise<{ asked: number; has: number; none: number }> {
  if (!config || !apiKey) return { asked: 0, has: 0, none: 0 };
  const fetchFn = opts.fetchFn ?? fetch;
  const now = opts.now ?? Date.now();
  const l = load();
  const due = Object.entries(l.names).filter(([, e]) => opts.all || !e.fmp || now - Date.parse(e.fmp.at) > FMP_RECHECK_MS);
  const candidates = (t: string) => [...new Set([...(opts.more?.(t) ?? []).map(key).filter(Boolean), ...fmpCandidates(t)])];
  const spellings = [...new Set(due.flatMap(([t]) => candidates(t)))];
  const rows = new Map<string, any>();
  const answered = new Set<string>();
  for (let i = 0; i < spellings.length; i += FMP_BATCH) {
    const part = spellings.slice(i, i + FMP_BATCH);
    try {
      const r = await fetchFn(`https://financialmodelingprep.com/api/v3/quote/${part.map(encodeURIComponent).join(",")}?apikey=${encodeURIComponent(apiKey)}`);
      if (!r.ok) continue;
      const j: any = await r.json();
      if (!Array.isArray(j)) continue; // a refusal is an object
      for (const s of part) answered.add(s);
      for (const row of j) if (row?.symbol && typeof row.price === "number") rows.set(String(row.symbol).toUpperCase(), row);
    } catch { /* left unasked */ }
  }
  let asked = 0, has = 0, none = 0;
  const at = new Date(now).toISOString();
  for (const [t, e] of due) {
    const c = candidates(t);
    if (!c.every((s) => answered.has(s))) continue;
    const hit = c.find((s) => rows.has(s));
    const row = hit ? rows.get(hit) : null;
    e.fmp = hit ? { symbol: hit, name: row?.name ?? undefined, exchange: row?.exchange ?? undefined, at } : { symbol: null, at };
    asked++;
    if (hit) has++; else none++;
  }
  if (asked) flushYahooLedger();
  return { asked, has, none };
}

export interface YahooLeftRow {
  ticker: string;
  kind: YahooKind;
  /** What Yahoo answered for it (a use found from a cache file has no count yet). */
  uses: YahooUse[];
  daily: number;
  hourly: number;
  quote: number;
  first: string;
  last: string;
  seeded: boolean;
  /** The store holds it now (it was Yahoo's when last asked). */
  heldNow: boolean;
  fmp: YahooName["fmp"] | null;
  /** Its Global Universe row, when one prices under this symbol. */
  gu: GuFlags | null;
}

/** What the Global Universe says of a name: its row id, whether the alert database lists it (`listed`), whether FMP
 *  can price it (`fmp`: universe sync's verdict), whether it has prices (`prices`: false = Yahoo is off and the copy
 *  has no bars for it, so the universe left it out of its lists), its alert symbol, and whether the store holds the row
 *  (`held`: the hub answers it when asked by the row's id; Yahoo answered because a reader asked by another spelling). */
export interface GuFlags { ticker: string; listed: boolean; fmp: boolean; prices?: boolean; alertSymbol: string | null; held: boolean }

/** The ledger for Data Management and the check: each name, newest first, and the counts. */
export function yahooLeftReport(l: YahooLedgerFile, holds: (sym: string) => boolean, guOf: (sym: string) => GuFlags | null = () => null) {
  const rows: YahooLeftRow[] = Object.entries(l.names).map(([t, e]) => ({
    ticker: t,
    kind: yahooKind(t),
    uses: (["daily", "hourly", "quote"] as const).filter((u) => e[u] !== undefined),
    daily: e.daily ?? 0,
    hourly: e.hourly ?? 0,
    quote: e.quote ?? 0,
    first: e.first,
    last: e.last,
    seeded: !!e.seeded,
    heldNow: holds(t),
    fmp: e.fmp ?? null,
    gu: guOf(t),
  })).sort((a, b) => b.last.localeCompare(a.last) || a.ticker.localeCompare(b.ticker));
  const left = rows.filter((r) => !r.heldNow);
  const byKind: Record<string, number> = {};
  for (const r of left) byKind[r.kind] = (byKind[r.kind] ?? 0) + 1;
  const counts = {
    names: left.length,
    heldNow: rows.length - left.length,
    byKind,
    daily: left.filter((r) => r.uses.includes("daily")).length,
    hourly: left.filter((r) => r.uses.includes("hourly")).length,
    quote: left.filter((r) => r.uses.includes("quote")).length,
    fmpHas: left.filter((r) => r.fmp?.symbol).length,
    fmpNone: left.filter((r) => r.fmp && !r.fmp.symbol).length,
    fmpUnasked: left.filter((r) => !r.fmp).length,
    gu: {
      none: left.filter((r) => !r.gu).length,
      noPrices: left.filter((r) => r.gu?.prices === false).length,
      retired: left.filter((r) => r.gu && !r.gu.listed && r.gu.prices !== false).length,
      fmpCant: left.filter((r) => r.gu?.listed && !r.gu.fmp).length,
      listedNotHeld: left.filter((r) => r.gu?.listed && r.gu.fmp && !r.gu.held).length,
      heldByRow: left.filter((r) => r.gu?.listed && r.gu.held).length,
    },
  };
  const forced = Object.fromEntries(YAHOO_WHYS.filter((w) => l.forced[w]).map((w) => [w, { asks: l.forced[w]!.asks, names: l.forced[w]!.names.length }]));
  return { since: l.since, seeded: l.seeded ?? null, counts, forced, forcedNames: l.forced, searches: l.searches, rows };
}
