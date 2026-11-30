// Historical earnings prints for one symbol — dates, EPS / revenue actual vs.
// estimate, and the report timing (bmo / amc) that decides which bar is the
// reaction bar (docs/earnings-reaction-plan.md §1, §3).
//
// Two FMP feeds, two disk caches (both tiny, both under the shared data dir):
//  - per symbol  `earnings-history/<SYM>.json`: /stable/earnings?symbol= —
//    dates + surprise back ~10y, no timing. 24h TTL, stale-served on failure.
//  - per date    `earnings-timing/<YYYY-MM-DD>.json`: /stable/earnings-calendar
//    for that single day with includeReportTimes — {symbol: "bmo"|"amc"|""}
//    for EVERY reporter that day, so one call covers every universe name
//    that printed then. A past day is final once fetched; today / future
//    days are refetched after 12h (reschedules). Only dates within
//    TIMING_YEARS are asked for — older prints fall back to the per-ticker
//    majority on the client.
// FMP_API_KEY only exists on prod; without it the route answers {rows: []}.
import fs from "fs";
import path from "path";
import { sharedDataDir } from "./dataMode";
import { yahooSymbolCandidates } from "./yahooPrices";

export interface EarningsHistoryRow {
  date: string;
  /** "bmo" | "amc" | "" (FMP had the day but no time) | null (day not fetched). */
  time: "bmo" | "amc" | "" | null;
  epsActual: number | null;
  epsEstimated: number | null;
  revenueActual: number | null;
  revenueEstimated: number | null;
}

export interface EarningsHistoryResponse {
  symbol: string;
  fmpSymbol: string;
  rows: EarningsHistoryRow[];
  /** Dates whose timing could not be fetched this time (FMP down / budget). */
  timingPending: number;
  fetchedAt: number | null;
  noKey?: boolean;
  stale?: boolean;
}

const HISTORY_TTL_MS = 24 * 3600 * 1000;
const TIMING_TTL_MS = 12 * 3600 * 1000;
const TIMING_YEARS = 6;
const TIMING_CONCURRENCY = 4;
const TIMING_BUDGET_PER_REQUEST = 40;
let fetchFailedAt = 0;

const histDir = () => path.join(sharedDataDir(), "earnings-history");
const timingDir = () => path.join(sharedDataDir(), "earnings-timing");
const ensure = (d: string) => { if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); };
const num = (v: any) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const etToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());

/** FMP's symbol for an internal ticker (same convention as the Yahoo mapper;
 *  US share classes use the dash form, BRK.B → BRK-B). */
export function fmpSymbolFor(internal: string): string {
  const sym = internal.toUpperCase();
  // Region-coded names (BKG-GB → BKG.L) keep the venue suffix; a plain US
  // ticker with a share-class dot takes the dash form.
  if (/-[A-Z]{2}$/.test(sym)) return yahooSymbolCandidates(sym)[0] ?? sym;
  return sym.replace(/\./g, "-");
}

function readCache<T>(file: string): T | null {
  try { return JSON.parse(fs.readFileSync(file, "utf-8")) as T; } catch { return null; }
}

async function fetchSymbolRows(fmpSymbol: string, key: string): Promise<EarningsHistoryRow[] | null> {
  const url = `https://financialmodelingprep.com/stable/earnings?symbol=${encodeURIComponent(fmpSymbol)}&limit=200&apikey=${key}`;
  const resp = await fetch(url);
  if (!resp.ok) return null;
  const raw = await resp.json();
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const rows: EarningsHistoryRow[] = [];
  for (const r of raw) {
    const date = typeof r?.date === "string" ? r.date.slice(0, 10) : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || seen.has(date)) continue;
    seen.add(date);
    rows.push({ date, time: null, epsActual: num(r.epsActual), epsEstimated: num(r.epsEstimated), revenueActual: num(r.revenueActual), revenueEstimated: num(r.revenueEstimated) });
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return rows;
}

interface TimingFile { fetchedAt: number; final: boolean; times: Record<string, "bmo" | "amc" | ""> }

/** Report times for one day: cached file, else one calendar call for that day. */
async function timingForDate(date: string, key: string, today: string): Promise<TimingFile | null> {
  const file = path.join(timingDir(), `${date}.json`);
  const cached = readCache<TimingFile>(file);
  if (cached && (cached.final || Date.now() - cached.fetchedAt < TIMING_TTL_MS)) return cached;
  if (Date.now() - fetchFailedAt < 3600 * 1000) return cached;
  const url = `https://financialmodelingprep.com/stable/earnings-calendar?from=${date}&to=${date}&includeReportTimes=true&apikey=${key}`;
  try {
    const resp = await fetch(url);
    if (!resp.ok) { fetchFailedAt = Date.now(); return cached; }
    const raw = await resp.json();
    if (!Array.isArray(raw)) { fetchFailedAt = Date.now(); return cached; }
    const times: Record<string, "bmo" | "amc" | ""> = {};
    for (const r of raw) {
      if (!r?.symbol || String(r.date ?? "").slice(0, 10) !== date) continue;
      const t = r.time === "bmo" || r.time === "amc" ? r.time : "";
      times[String(r.symbol).toUpperCase()] = t;
    }
    // A capped response (4000 rows, tail kept) may miss symbols — not final.
    const out: TimingFile = { fetchedAt: Date.now(), final: date < today && raw.length < 4000, times };
    ensure(timingDir());
    try { fs.writeFileSync(file, JSON.stringify(out)); } catch { /* read-only fs: serve anyway */ }
    fetchFailedAt = 0;
    return out;
  } catch {
    fetchFailedAt = Date.now();
    return cached;
  }
}

/** Timing rows the forward-calendar cache already holds (no FMP call). */
function timingFromForwardCalendar(): Map<string, Map<string, "bmo" | "amc" | "">> {
  const out = new Map<string, Map<string, "bmo" | "amc" | "">>();
  const cal = readCache<{ rows?: any[] }>(path.join(sharedDataDir(), "earnings-calendar.json"));
  for (const r of cal?.rows ?? []) {
    if (!r?.symbol || typeof r?.date !== "string") continue;
    const t = r.time === "bmo" || r.time === "amc" ? r.time : "";
    if (!out.has(r.date)) out.set(r.date, new Map());
    out.get(r.date)!.set(String(r.symbol).toUpperCase(), t);
  }
  return out;
}

/** FMP report rows for report-date stamping (server/fundamentals/project.ts):
 *  the cached history at any age, else one per-symbol fetch (rows only — no
 *  timing calls) written to the same cache loadEarningsHistory reads. [] with
 *  no key / FMP down. Cheap enough to call inside a projection run. */
export async function earningsRowsForStamping(internal: string): Promise<EarningsHistoryRow[]> {
  const symbol = internal.toUpperCase();
  const file = path.join(histDir(), `${symbol.replace(/[^A-Z0-9.\-]/g, "_")}.json`);
  const cached = readCache<{ fetchedAt: number; rows: EarningsHistoryRow[] }>(file);
  if (cached?.rows) return cached.rows;
  const key = process.env.FMP_API_KEY?.trim() ?? "";
  if (!key || Date.now() - fetchFailedAt < 3600 * 1000) return [];
  const rows = await fetchSymbolRows(fmpSymbolFor(symbol), key).catch(() => null);
  if (!rows) { fetchFailedAt = Date.now(); return []; }
  try { ensure(histDir()); fs.writeFileSync(file, JSON.stringify({ fetchedAt: Date.now(), rows })); } catch { /* serve anyway */ }
  return rows;
}

export async function loadEarningsHistory(internal: string): Promise<EarningsHistoryResponse> {
  const symbol = internal.toUpperCase();
  const fmpSymbol = fmpSymbolFor(symbol);
  const key = process.env.FMP_API_KEY?.trim() ?? "";
  const file = path.join(histDir(), `${symbol.replace(/[^A-Z0-9.\-]/g, "_")}.json`);
  const cached = readCache<{ fetchedAt: number; rows: EarningsHistoryRow[] }>(file);
  if (!key) return { symbol, fmpSymbol, rows: cached?.rows ?? [], timingPending: 0, fetchedAt: cached?.fetchedAt ?? null, noKey: true };

  let rows = cached && Date.now() - cached.fetchedAt < HISTORY_TTL_MS ? cached.rows : null;
  let stale = false;
  let fetchedAt = cached?.fetchedAt ?? null;
  if (!rows) {
    const fresh = Date.now() - fetchFailedAt < 3600 * 1000 ? null : await fetchSymbolRows(fmpSymbol, key).catch(() => null);
    if (fresh) {
      // Timing already resolved in the previous cache carries over.
      const prevTime = new Map((cached?.rows ?? []).map((r) => [r.date, r.time] as const));
      rows = fresh.map((r) => ({ ...r, time: prevTime.get(r.date) ?? null }));
      fetchedAt = Date.now();
      ensure(histDir());
      try { fs.writeFileSync(file, JSON.stringify({ fetchedAt, rows })); } catch { /* serve anyway */ }
      fetchFailedAt = 0;
    } else {
      fetchFailedAt = fetchFailedAt || Date.now();
      rows = cached?.rows ?? [];
      stale = true;
    }
  }

  // Timing: fill null rows within the window, newest first, within the budget.
  const today = etToday();
  const cutoff = `${Number(today.slice(0, 4)) - TIMING_YEARS}${today.slice(4)}`;
  const fwd = timingFromForwardCalendar();
  const want = rows.filter((r) => r.time === null && r.date >= cutoff && r.date <= today).map((r) => r.date).reverse();
  let pending = 0;
  let changed = false;
  const todo: string[] = [];
  for (const d of want) {
    const t = fwd.get(d)?.get(fmpSymbol);
    if (t !== undefined && d < today) { const row = rows.find((r) => r.date === d)!; row.time = t; changed = true; }
    else todo.push(d);
  }
  const budget = todo.slice(0, TIMING_BUDGET_PER_REQUEST);
  pending = todo.length - budget.length;
  let next = 0;
  await Promise.all(Array.from({ length: TIMING_CONCURRENCY }, async () => {
    while (next < budget.length) {
      const d = budget[next++];
      const tf = await timingForDate(d, key, today);
      const row = rows!.find((r) => r.date === d)!;
      if (!tf) { pending++; continue; }
      const t = tf.times[fmpSymbol];
      if (t !== undefined) { row.time = t; changed = true; }
      else if (tf.final) { row.time = ""; changed = true; }
      else pending++;
    }
  }));
  if (changed && fetchedAt) { try { fs.writeFileSync(file, JSON.stringify({ fetchedAt, rows })); } catch { /* ok */ } }
  return { symbol, fmpSymbol, rows, timingPending: pending, fetchedAt, stale: stale || undefined };
}
