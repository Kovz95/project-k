// Last reported earnings, every universe name — the Reported column on
// Universe › Workbook and › Global.
//
// FMP's /stable/earnings-calendar answers PAST days too, with the actuals
// filled in once a company has printed. This module keeps, per FMP symbol, the
// most recent prints (data/earnings-last.json) and refreshes them on its own:
//   - backfill once: the last BACKFILL_DAYS (covers semi-annual reporters)
//   - every REFRESH_MS: re-read the last WINDOW_DAYS, so a print shows up the
//     next refresh after FMP posts it (after-market reporters: that evening
//     or the next morning), and a date FMP has since moved is dropped again.
//   - every RECENT_MS: re-read today and the RECENT_DAYS before it (one call),
//     so a Q4 report's results reach the valuations sent to the alert engine
//     before that market's next alert run (server/valuationInputs.ts
//     rollAheadDay). It writes the file only when a print changed: the sender
//     runs again when the file does.
// What counts as "reported": a past-or-today row WITH an actual (EPS or
// revenue), or a row ≥ NO_ACTUAL_GRACE_DAYS past without one (small listings
// FMP never posts actuals for) that is still on FMP's calendar.
// FMP_API_KEY exists only on prod; without it nothing is fetched.
import fs from "fs";
import path from "path";
import { sharedDataDir } from "./dataMode";
import { earningsSymbolIndex, tagEarningsRows } from "./earningsSymbols";

export interface LastPrint {
  date: string;
  time: "bmo" | "amc" | "";
  epsActual: number | null;
  epsEstimated: number | null;
  revenueActual: number | null;
  revenueEstimated: number | null;
}
interface Store {
  v: 1;
  /** last successful refresh (ms) */
  updatedAt: number;
  /** earliest day the store has been filled from (backfill done when set) */
  backfilledFrom: string | null;
  /** FMP symbol → up to KEEP prints, newest first */
  bySymbol: Record<string, LastPrint[]>;
}

const BACKFILL_DAYS = 200;
const WINDOW_DAYS = 14;
const NO_ACTUAL_GRACE_DAYS = 3;
const KEEP = 4;
const REFRESH_MS = 6 * 3600 * 1000;
const RECENT_DAYS = 2;
const RECENT_MS = 3600 * 1000;
const CONCURRENCY = 4;

const storeFile = () => path.join(sharedDataDir(), "earnings-last.json");
const num = (v: any) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const etIso = (msOffset = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(Date.now() + msOffset));
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

function readStore(): Store {
  try {
    const s = JSON.parse(fs.readFileSync(storeFile(), "utf-8"));
    if (s && s.v === 1 && s.bySymbol) return s;
  } catch { /* none yet */ }
  return { v: 1, updatedAt: 0, backfilledFrom: null, bySymbol: {} };
}
function writeStore(s: Store): void {
  const f = storeFile();
  fs.writeFileSync(f + ".tmp", JSON.stringify(s));
  fs.renameSync(f + ".tmp", f);
}

/** One calendar window, split while FMP's 4000-row cap (it keeps the tail) bites. null = failed. */
async function fetchWindow(a: string, b: string, key: string, depth = 0): Promise<any[] | null> {
  const url = `https://financialmodelingprep.com/stable/earnings-calendar?from=${a}&to=${b}&includeReportTimes=true&apikey=${key}`;
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const raw = await resp.json();
    if (!Array.isArray(raw)) return null;
    if (raw.length >= 4000 && a < b && depth < 4) {
      const days = Math.round((new Date(`${b}T12:00:00Z`).getTime() - new Date(`${a}T12:00:00Z`).getTime()) / 86400000);
      const mid = addDays(a, Math.floor(days / 2));
      const [x, y] = await Promise.all([fetchWindow(a, mid, key, depth + 1), fetchWindow(addDays(mid, 1), b, key, depth + 1)]);
      return x && y ? [...x, ...y] : null;
    }
    return raw;
  } catch { return null; }
}

/** Read [from, to] in 3-day chunks; null when any chunk failed (the store is then left alone). */
async function fetchRange(from: string, to: string, key: string): Promise<any[] | null> {
  const chunks: Array<[string, string]> = [];
  for (let a = from; a <= to; a = addDays(a, 3)) chunks.push([a, addDays(a, 2) < to ? addDays(a, 2) : to]);
  const out: any[] = [];
  for (let i = 0; i < chunks.length; i += CONCURRENCY) {
    const got = await Promise.all(chunks.slice(i, i + CONCURRENCY).map(([a, b]) => fetchWindow(a, b, key)));
    if (got.some((g) => g === null)) return null;
    for (const g of got) out.push(...(g as any[]));
  }
  return out;
}

/** Fold one fetched window into the store: prints inside [from, to] are replaced by what FMP says now. */
export function mergeWindow(store: Store, rows: any[], from: string, to: string, today: string): void {
  const graceEdge = addDays(today, -NO_ACTUAL_GRACE_DAYS);
  const fresh = new Map<string, LastPrint[]>();
  for (const r of rows) {
    const sym = String(r?.symbol ?? "").toUpperCase();
    const date = String(r?.date ?? "").slice(0, 10);
    if (!sym || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from || date > to || date > today) continue;
    const p: LastPrint = {
      date,
      time: r.time === "bmo" || r.time === "amc" ? r.time : "",
      epsActual: num(r.epsActual), epsEstimated: num(r.epsEstimated),
      revenueActual: num(r.revenueActual), revenueEstimated: num(r.revenueEstimated),
    };
    const hasActual = p.epsActual != null || p.revenueActual != null;
    if (!hasActual && date > graceEdge) continue;
    const list = fresh.get(sym) ?? [];
    if (!list.some((x) => x.date === date)) list.push(p);
    fresh.set(sym, list);
  }
  const syms = new Set([...Object.keys(store.bySymbol), ...fresh.keys()]);
  for (const sym of syms) {
    const kept = (store.bySymbol[sym] ?? []).filter((p) => p.date < from || p.date > to);
    const merged = [...kept, ...(fresh.get(sym) ?? [])].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, KEEP);
    if (merged.length) store.bySymbol[sym] = merged;
    else delete store.bySymbol[sym];
  }
}

let running: Promise<void> | null = null;
let lastError: string | null = null;

/** Backfill once, then refresh the recent window. Safe to call any time (single-flight). */
export function refreshEarningsLast(): Promise<void> {
  return refresh(false);
}

/** Re-read the last few days only (after the backfill). Single-flight with refreshEarningsLast. */
export function refreshRecentEarnings(): Promise<void> {
  return refresh(true);
}

function refresh(recent: boolean): Promise<void> {
  if (running) return running;
  running = (async () => {
    const key = process.env.FMP_API_KEY?.trim() ?? "";
    if (!key) return;
    const store = readStore();
    if (recent && !store.backfilledFrom) return; // the full refresh backfills first
    const today = etIso();
    const from = recent ? addDays(today, -RECENT_DAYS) : store.backfilledFrom ? addDays(today, -WINDOW_DAYS) : addDays(today, -BACKFILL_DAYS);
    const rows = await fetchRange(from, today, key);
    if (!rows) { lastError = `FMP fetch failed ${new Date().toISOString()}`; console.warn("[earnings-last] FMP refresh failed; keeping the previous store"); return; }
    const before = recent ? JSON.stringify(store.bySymbol) : "";
    mergeWindow(store, rows, from, today, today);
    lastError = null;
    if (recent && JSON.stringify(store.bySymbol) === before) return;
    if (!store.backfilledFrom) store.backfilledFrom = from;
    store.updatedAt = Date.now();
    writeStore(store);
    console.log(`[earnings-last] ${from}..${today}: ${rows.length} calendar rows → ${Object.keys(store.bySymbol).length} symbols`);
  })()
    .catch((e) => { lastError = String(e?.message ?? e); console.warn(`[earnings-last] ${lastError}`); })
    .finally(() => { running = null; });
  return running;
}

/** When the store was last written ("-" before its first write): the valuation sender runs again when it moves. */
export function earningsLastStamp(): string {
  try { return String(fs.statSync(storeFile()).mtimeMs); } catch { return "-"; }
}

/** Start the background schedule (boot + every REFRESH_MS, and the last days every RECENT_MS). */
export function startEarningsLastSchedule(): void {
  setTimeout(() => { void refreshEarningsLast(); }, 90 * 1000);
  setInterval(() => { void refreshEarningsLast(); }, REFRESH_MS).unref?.();
  setInterval(() => { void refreshRecentEarnings(); }, RECENT_MS).unref?.();
}

/** Each workbook name's recent reports (server/fyRollDay.ts), by the names the ticker files have. */
export function reportsByTicker(dataDir: string): Map<string, LastPrint[]> {
  const index = earningsSymbolIndex(dataDir), out = new Map<string, LastPrint[]>();
  for (const [symbol, prints] of Object.entries(readStore().bySymbol)) for (const t of index.get(symbol.toUpperCase()) ?? []) out.set(t, [...(out.get(t) ?? []), ...prints]);
  return out;
}

/** Universe names' latest print, tagged with the internal tickers the client keys on. */
export function earningsLastResponse(dataDir: string) {
  const store = readStore();
  const rows = Object.entries(store.bySymbol).map(([symbol, prints]) => ({ symbol, ...prints[0] }));
  return {
    updatedAt: store.updatedAt || null,
    backfilledFrom: store.backfilledFrom,
    stale: !store.updatedAt || Date.now() - store.updatedAt > 2 * REFRESH_MS,
    lastError,
    rows: tagEarningsRows(rows, dataDir),
  };
}
