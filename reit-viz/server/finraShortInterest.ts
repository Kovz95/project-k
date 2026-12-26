// FINRA consolidated short interest (docs/finra-short-interest-plan.md).
//
// FINRA publishes short interest for every US-listed stock twice a month
// (settlement on the 15th and month-end) through a public API with no key.
// This module keeps a SHARED store of those reports for the union of every
// data mode's workbook names, and projects them into each mode's ticker files
// as new series. The workbook's own "Short Interest%" is never touched:
//
//   Short Interest% (FINRA)      shares short ÷ shares outstanding × 100
//                                (shares outstanding = FMP market cap ÷ close on
//                                the settlement date, from the cached caps only)
//   Days to Cover (FINRA)        FINRA's days-to-cover
//   Shares Short (FINRA)         FINRA's short position, in shares
//   SI Δ Last Report / 1M / 3M / 6M (FINRA)
//                                change in Short Interest% (FINRA) vs 1 / 2 / 6 /
//                                12 reports back, in percentage points
//
// Dating (no look-ahead): a report is stamped on the first axis day on or
// after settlement + PUBLICATION_LAG_BUSINESS_DAYS business days (FINRA
// publishes ~7–9 business days after settlement), held until the next report,
// and blanked HOLD_MAX_BARS bars after the last one, so a name FINRA stopped
// covering goes stale instead of holding forever.
//
// Store: data/finra-short-interest.json. FINRA failures never overwrite or
// shrink a good store (same rule as the FMP callers). The projection is
// derived data: it is re-applied after every other data write (uploads,
// merges, the price extension's strip / re-extend), and remembers the keys it
// wrote (data/modes/<mode>/finra-si-projection.json) so it can strip them first.
import fs from "fs";
import path from "path";
import { rleDecode, rleEncode, type RleArray } from "./realign";
import { beginDataWrite, onDataWritten, yieldToLoop } from "./dataWriteLock";
import { DATA_MODES, modeDataDir, sharedDataDir } from "./dataMode";
import { cachedCapRows } from "./marketCaps";

export const FINRA_SI_LABEL = "finra-si";
const API = "https://api.finra.org/data/group/otcMarket/name/consolidatedShortInterest";
const HISTORY_FROM = "2017-01-01";
const TAIL_DAYS = 60;
const CHUNK = 100;
const PAGE = 5000;
const REFRESH_MS = 12 * 3600_000;
const BACKOFF_MS = 3600_000;
const EMPTY_REPROBE_MS = 7 * 86400_000;
const PROJECT_DEBOUNCE_MS = 15_000;
export const PUBLICATION_LAG_BUSINESS_DAYS = 9;
export const HOLD_MAX_BARS = 45;
/** A cap row further than this before the settlement date isn't used. */
const CAP_MAX_GAP_DAYS = 10;

export const FINRA_SI_PCT = "Short Interest% (FINRA)";
export const FINRA_DTC = "Days to Cover (FINRA)";
export const FINRA_SHARES = "Shares Short (FINRA)";
export const FINRA_SI_DELTAS: ReadonlyArray<readonly [string, number]> = [
  ["SI Δ Last Report (FINRA)", 1],
  ["SI Δ 1M (FINRA)", 2],
  ["SI Δ 3M (FINRA)", 6],
  ["SI Δ 6M (FINRA)", 12],
];

/** [settlement date, shares short, average daily volume, days to cover] */
export type FinraReport = [string, number, number | null, number | null];

export interface FinraStore {
  fetchedAt: string;
  latestSettlement: string;
  /** ticker → when it was last asked for full history */
  probed: Record<string, string>;
  rows: Record<string, FinraReport[]>;
  lastRun?: { at: string; ok: boolean; message: string };
}

interface Manifest { updatedAt: string; storeFetchedAt: string; keys: Record<string, string[]> }

const storeFile = () => path.join(sharedDataDir(), "finra-short-interest.json");
const manifestFile = (dataDir: string) => path.join(dataDir, "finra-si-projection.json");

function readJSON<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}
function writeAtomic(file: string, body: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + ".tmp", body);
  fs.renameSync(file + ".tmp", file);
}

export function readFinraStore(): FinraStore {
  const s = readJSON<FinraStore | null>(storeFile(), null);
  return s && s.rows ? s : { fetchedAt: "", latestSettlement: "", probed: {}, rows: {} };
}
function readManifest(dataDir: string): Manifest {
  const m = readJSON<Manifest | null>(manifestFile(dataDir), null);
  return m && m.keys ? m : { updatedAt: "", storeFetchedAt: "", keys: {} };
}

/** Workbook ticker → FINRA symbol (share classes carry no separator: BRK/B → BRKB). */
export function finraSymbol(ticker: string): string {
  return ticker.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
}

/** settlement + n business days (weekends skipped; holidays ignored — the
 *  lag is already conservative). */
export function addBusinessDays(iso: string, n: number): string {
  const d = new Date(iso + "T00:00:00Z");
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d.toISOString().slice(0, 10);
}

/** All reports for `symbols` with settlement in [from, to], paged. */
async function fetchReports(symbols: string[], from: string, to: string): Promise<any[]> {
  const out: any[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const resp = await fetch(API, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        limit: PAGE,
        offset,
        fields: ["symbolCode", "settlementDate", "currentShortPositionQuantity", "averageDailyVolumeQuantity", "daysToCoverQuantity"],
        domainFilters: [{ fieldName: "symbolCode", values: symbols }],
        dateRangeFilters: [{ fieldName: "settlementDate", startDate: from, endDate: to }],
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (resp.status === 204) break; // nothing (more) to return
    if (!resp.ok) throw new Error(`FINRA ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
    const page = await resp.json();
    if (!Array.isArray(page)) throw new Error("FINRA: unexpected payload");
    out.push(...page);
    const total = Number(resp.headers.get("record-total"));
    if (page.length < PAGE || (Number.isFinite(total) && offset + page.length >= total)) break;
  }
  return out;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function toReport(r: any): FinraReport | null {
  const d = typeof r?.settlementDate === "string" ? r.settlementDate.slice(0, 10) : "";
  const sh = num(r?.currentShortPositionQuantity);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || sh == null || sh < 0) return null;
  return [d, sh, num(r?.averageDailyVolumeQuantity), num(r?.daysToCoverQuantity)];
}

/** A non-US listing ("BLND-GB", "SGRO-GB"): FINRA has nothing for it, and
 *  stripping the suffix could match an unrelated US symbol. A one-letter share
 *  class ("BRK-B") is kept. */
export const isNonUsListing = (ticker: string): boolean => /-[A-Z]{2,}$/i.test(ticker);

/** Every data mode's US workbook tickers. */
function universe(): string[] {
  const out = new Set<string>();
  for (const m of DATA_MODES) {
    for (const t of readJSON<any[]>(path.join(modeDataDir(m), "tickers.json"), [])) {
      if (t?.ticker && !isNonUsListing(String(t.ticker))) out.add(String(t.ticker).toUpperCase());
    }
  }
  return [...out].sort();
}

let refreshing: Promise<{ changed: boolean; message: string }> | null = null;
let failedAt = 0;
export const finraStats = { requests: 0, lastError: "" };

/** Pull new / revised reports into the store. Never throws; a failure keeps the old store. */
export function refreshFinraSI(force = false): Promise<{ changed: boolean; message: string }> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    if (!force && Date.now() - failedAt < BACKOFF_MS) return { changed: false, message: "backing off after a failure" };
    const store = readFinraStore();
    const before = JSON.stringify(store.rows);
    const tickers = universe();
    // Names that left every mode's workbook (or non-US listings) leave the store.
    const keep = new Set(tickers);
    for (const t of Object.keys(store.probed)) if (!keep.has(t)) delete store.probed[t];
    for (const t of Object.keys(store.rows)) if (!keep.has(t)) delete store.rows[t];
    const now = Date.now();
    const today = new Date().toISOString().slice(0, 10);
    const bySymbol = (list: string[]) => {
      const m = new Map<string, string[]>();
      for (const t of list) { const s = finraSymbol(t); m.set(s, [...(m.get(s) ?? []), t]); }
      return m;
    };
    const backfill = tickers.filter((t) => {
      const at = store.probed[t];
      if (!at) return true;
      return !(store.rows[t]?.length) && now - Date.parse(at) > EMPTY_REPROBE_MS;
    });
    const tail = tickers.filter((t) => !backfill.includes(t) && store.rows[t]?.length);
    try {
      // Full history for names never asked for (or FINRA had nothing for a week ago).
      for (let i = 0; i < backfill.length; i += CHUNK) {
        const chunk = bySymbol(backfill.slice(i, i + CHUNK));
        finraStats.requests++;
        const got = await fetchReports([...chunk.keys()], HISTORY_FROM, today);
        const fresh = new Map<string, FinraReport[]>();
        for (const r of got) {
          const rep = toReport(r);
          if (!rep) continue;
          for (const t of chunk.get(String(r.symbolCode)) ?? []) fresh.set(t, [...(fresh.get(t) ?? []), rep]);
        }
        for (const ts of chunk.values()) for (const t of ts) {
          const rows = fresh.get(t) ?? [];
          // never shrink what we already had (a partial answer)
          if (rows.length >= (store.rows[t]?.length ?? 0)) store.rows[t] = rows.sort((a, b) => a[0].localeCompare(b[0]));
          store.probed[t] = new Date().toISOString();
        }
      }
      // Recent window for everyone else: new reports + FINRA revisions.
      const from = isoDaysAgo(TAIL_DAYS);
      for (let i = 0; i < tail.length; i += CHUNK) {
        const chunk = bySymbol(tail.slice(i, i + CHUNK));
        finraStats.requests++;
        const got = await fetchReports([...chunk.keys()], from, today);
        for (const r of got) {
          const rep = toReport(r);
          if (!rep) continue;
          for (const t of chunk.get(String(r.symbolCode)) ?? []) {
            const m = new Map((store.rows[t] ?? []).map((x) => [x[0], x] as const));
            m.set(rep[0], rep);
            store.rows[t] = [...m.values()].sort((a, b) => a[0].localeCompare(b[0]));
          }
        }
      }
    } catch (e: any) {
      failedAt = Date.now();
      finraStats.lastError = String(e?.message ?? e);
      const message = `failed: ${finraStats.lastError}`;
      const st = readFinraStore();
      writeAtomic(storeFile(), JSON.stringify({ ...st, lastRun: { at: new Date().toISOString(), ok: false, message } }));
      console.warn(`[finra-si] ${message}`);
      return { changed: false, message };
    }
    const changed = JSON.stringify(store.rows) !== before;
    let latest = "";
    for (const rows of Object.values(store.rows)) { const l = rows[rows.length - 1]?.[0]; if (l && l > latest) latest = l; }
    const covered = Object.values(store.rows).filter((r) => r.length).length;
    const message = `${changed ? "updated" : "no new reports"} · ${covered}/${tickers.length} names covered · latest settlement ${latest || "—"}`
      + (backfill.length ? ` · backfilled ${backfill.length}` : "");
    store.latestSettlement = latest;
    if (changed || !store.fetchedAt) store.fetchedAt = new Date().toISOString();
    store.lastRun = { at: new Date().toISOString(), ok: true, message };
    writeAtomic(storeFile(), JSON.stringify(store));
    console.log(`[finra-si] ${message}`);
    return { changed, message };
  })().finally(() => { refreshing = null; });
  return refreshing;
}

// ── Projection ────────────────────────────────────────────────────────────

/** First index with dates[i] >= target, or -1 when past the end. */
function firstIdxOnOrAfter(dates: string[], target: string): number {
  let lo = 0, hi = dates.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (dates[mid] < target) lo = mid + 1; else hi = mid; }
  return lo < dates.length ? lo : -1;
}

/** Last [date, value] row with date <= target, or null. */
function rowOnOrBefore(rows: [string, number][], target: string): [string, number] | null {
  let lo = 0, hi = rows.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (rows[mid][0] <= target) lo = mid + 1; else hi = mid; }
  return lo > 0 ? rows[lo - 1] : null;
}

const round = (v: number, dp: number) => Math.round(v * 10 ** dp) / 10 ** dp;

export interface FinraSeries { [name: string]: (number | null)[] }

/**
 * Pure: one ticker's reports → dense series on `dates` (exported for tests).
 * `close` is the ticker's close on the same axis; `caps` its FMP market caps
 * ascending (or null → no % series).
 */
export function buildFinraSeries(reports: FinraReport[], dates: string[], close: (number | null)[] | null, caps: [string, number][] | null): FinraSeries {
  const n = dates.length;
  if (!n || !reports.length) return {};
  const sorted = [...reports].sort((a, b) => a[0].localeCompare(b[0]));
  // Stamp each report on its publication day; later settlements win a shared day.
  const stamped: { idx: number; rep: FinraReport; pct: number | null }[] = [];
  for (const rep of sorted) {
    const pub = addBusinessDays(rep[0], PUBLICATION_LAG_BUSINESS_DAYS);
    if (pub < dates[0]) continue;
    const idx = firstIdxOnOrAfter(dates, pub);
    if (idx < 0) continue; // not published inside the axis yet
    let pct: number | null = null;
    if (close && caps?.length) {
      const capRow = rowOnOrBefore(caps, rep[0]);
      // close on / just before the settlement date
      let ci = firstIdxOnOrAfter(dates, rep[0]);
      if (ci < 0 || dates[ci] > rep[0]) ci = (ci < 0 ? n : ci) - 1;
      let back = 0;
      while (ci >= 0 && close[ci] == null && back < 5) { ci--; back++; }
      const c = ci >= 0 ? close[ci] : null;
      if (capRow && c != null && c > 0 && Date.parse(rep[0]) - Date.parse(capRow[0]) <= CAP_MAX_GAP_DAYS * 86400_000) {
        const shares = capRow[1] / c;
        const v = shares > 0 ? (rep[1] / shares) * 100 : NaN;
        if (Number.isFinite(v) && v >= 0 && v < 100) pct = v;
      }
    }
    if (stamped.length && stamped[stamped.length - 1].idx === idx) stamped.pop();
    stamped.push({ idx, rep, pct });
  }
  if (!stamped.length) return {};

  const fill = (vals: (number | null)[]): (number | null)[] | null => {
    const dense: (number | null)[] = new Array(n).fill(null);
    let any = false;
    for (let i = 0; i < stamped.length; i++) {
      const v = vals[i];
      if (v == null) continue;
      const start = stamped[i].idx;
      const nextStart = i + 1 < stamped.length ? stamped[i + 1].idx : n;
      const end = Math.min(nextStart, start + HOLD_MAX_BARS, n);
      for (let j = start; j < end; j++) dense[j] = v;
      any = true;
    }
    return any ? dense : null;
  };

  const out: FinraSeries = {};
  const put = (name: string, vals: (number | null)[]) => { const d = fill(vals); if (d) out[name] = d; };
  put(FINRA_SHARES, stamped.map((s) => s.rep[1]));
  put(FINRA_DTC, stamped.map((s) => (s.rep[3] == null ? null : round(s.rep[3], 2))));
  const pcts = stamped.map((s) => (s.pct == null ? null : round(s.pct, 4)));
  put(FINRA_SI_PCT, pcts);
  // Δ over the reports that have a %, counted in reports.
  const withPct = pcts.map((v, i) => (v == null ? -1 : i)).filter((i) => i >= 0);
  for (const [name, back] of FINRA_SI_DELTAS) {
    const vals: (number | null)[] = new Array(stamped.length).fill(null);
    for (let k = back; k < withPct.length; k++) {
      const i = withPct[k], j = withPct[k - back];
      vals[i] = round((pcts[i] as number) - (pcts[j] as number), 4);
    }
    put(name, vals);
  }
  return out;
}

export interface FinraProjectionStats { tickers: number; series: number }

/** Re-project the store onto one mode folder. Caller holds the data-write lock. */
export async function projectFinraSI(dataDir: string, store: FinraStore = readFinraStore()): Promise<FinraProjectionStats> {
  const stats: FinraProjectionStats = { tickers: 0, series: 0 };
  const tickersFile = path.join(dataDir, "tickers.json");
  if (!fs.existsSync(tickersFile)) return stats; // an empty mode
  const dates: string[] = readJSON(path.join(dataDir, "dates.json"), []);
  const metas: any[] = readJSON(tickersFile, []);
  const prev = readManifest(dataDir);
  const next: Manifest = { updatedAt: new Date().toISOString(), storeFetchedAt: store.fetchedAt, keys: {} };
  const touch = new Set<string>([...metas.map((m) => String(m.ticker)).filter((t) => store.rows[t.toUpperCase()]?.length), ...Object.keys(prev.keys)]);
  const metaByTicker = new Map<string, any>(metas.map((m) => [m.ticker, m]));
  let metasChanged = false;

  for (const ticker of touch) {
    await yieldToLoop();
    const file = path.join(dataDir, "tickers", `${ticker}.json`);
    if (!fs.existsSync(file)) continue;
    let raw: Record<string, RleArray>;
    try { raw = JSON.parse(fs.readFileSync(file, "utf8")); } catch { continue; }
    const oldKeys = new Set(prev.keys[ticker] ?? []);
    let changed = false;
    for (const k of oldKeys) if (k in raw) { delete raw[k]; changed = true; }

    const reports = store.rows[ticker.toUpperCase()] ?? [];
    const close = Array.isArray(raw.close) ? rleDecode(raw.close, dates.length) : null;
    const series = metaByTicker.has(ticker) ? buildFinraSeries(reports, dates, close, cachedCapRows(ticker)) : {};
    const written = Object.keys(series);
    for (const name of written) raw[name] = rleEncode(series[name]);
    if (written.length) {
      next.keys[ticker] = written;
      stats.tickers++;
      stats.series += written.length;
      changed = true;
    }
    if (changed) writeAtomic(file, JSON.stringify(raw));

    const meta = metaByTicker.get(ticker);
    if (meta && Array.isArray(meta.metrics)) {
      const nextMetrics = [...meta.metrics.filter((m: string) => !oldKeys.has(m) && !written.includes(m)), ...written];
      if (nextMetrics.length !== meta.metrics.length || nextMetrics.some((m: string, i: number) => m !== meta.metrics[i])) {
        meta.metrics = nextMetrics;
        metasChanged = true;
      }
    }
  }
  if (metasChanged) writeAtomic(tickersFile, JSON.stringify(metas, null, 2));
  writeAtomic(manifestFile(dataDir), JSON.stringify(next));
  return stats;
}

let invalidate: () => void = () => {};

/** Project onto every mode (takes the write lock; does not strip the price extension). */
export async function projectFinraSIAllModes(reason: string): Promise<Record<string, FinraProjectionStats>> {
  const release = await beginDataWrite(`${FINRA_SI_LABEL}:project`, { skipHooks: true });
  const out: Record<string, FinraProjectionStats> = {};
  try {
    const store = readFinraStore();
    for (const m of DATA_MODES) out[m] = await projectFinraSI(modeDataDir(m), store);
    invalidate();
  } finally {
    release();
  }
  const total = Object.values(out).reduce((a, s) => a + s.series, 0);
  if (total) console.log(`[finra-si] projected (${reason}): ${Object.entries(out).map(([m, s]) => `${m} ${s.series} series / ${s.tickers} names`).join(" · ")}`);
  return out;
}

/** For the price extension's afterExtend (caller already holds the lock):
 *  re-stamp onto the extended axis when the last projection is older. */
export async function projectFinraSIIfStale(dataDir: string, appliedAt: string): Promise<void> {
  const store = readFinraStore();
  const m = readManifest(dataDir);
  if (!Object.keys(store.rows).length && !Object.keys(m.keys).length) return;
  if (m.updatedAt && m.updatedAt >= appliedAt) return;
  const st = await projectFinraSI(dataDir, store);
  invalidate();
  console.log(`[finra-si] re-projected onto the extended axis: ${st.series} series / ${st.tickers} names`);
}

export function finraSIStatus() {
  const s = readFinraStore();
  const modes: Record<string, { updatedAt: string; tickers: number }> = {};
  for (const m of DATA_MODES) { const man = readManifest(modeDataDir(m)); modes[m] = { updatedAt: man.updatedAt, tickers: Object.keys(man.keys).length }; }
  return {
    fetchedAt: s.fetchedAt,
    latestSettlement: s.latestSettlement,
    names: Object.keys(s.probed).length,
    covered: Object.values(s.rows).filter((r) => r.length).length,
    lastRun: s.lastRun ?? null,
    requests: finraStats.requests,
    lastError: finraStats.lastError,
    publicationLagBusinessDays: PUBLICATION_LAG_BUSINESS_DAYS,
    projection: modes,
  };
}

/** Wire hooks; `schedule` turns on the FINRA fetches (production / FINRA_SI=1). */
export function initFinraSI(o: { invalidate: () => void; schedule: boolean }): void {
  invalidate = o.invalidate;
  // Any other data write (upload, merge, wipe…) may have replaced ticker files:
  // re-apply. The price extension's own writes are handled by afterExtend.
  let timer: NodeJS.Timeout | null = null;
  onDataWritten((label) => {
    if (label.startsWith(FINRA_SI_LABEL) || label.startsWith("price-extension")) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; projectFinraSIAllModes(`after ${label}`).catch((e) => console.warn(`[finra-si] projection failed: ${e?.message ?? e}`)); }, PROJECT_DEBOUNCE_MS);
  });
  // Boot: a store newer than a mode's projection (or a missing projection).
  setTimeout(() => {
    const s = readFinraStore();
    if (!Object.keys(s.rows).length) return;
    const stale = DATA_MODES.some((m) => fs.existsSync(path.join(modeDataDir(m), "tickers.json")) && readManifest(modeDataDir(m)).storeFetchedAt !== s.fetchedAt);
    if (stale) projectFinraSIAllModes("boot").catch(() => {});
  }, 20_000).unref?.();
  if (!o.schedule) return;
  const run = async () => {
    const r = await refreshFinraSI();
    if (r.changed) await projectFinraSIAllModes("new FINRA reports").catch(() => {});
  };
  setTimeout(() => { run().catch(() => {}); }, 4 * 60_000).unref?.();
  setInterval(() => { run().catch(() => {}); }, REFRESH_MS).unref?.();
}
