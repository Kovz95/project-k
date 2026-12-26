// Nightly global RS ratings for the Trend Template's C8
// (docs/minervini-trend-template-plan.md P2). IBD-style: weighted 3/6/9/12-month
// return (lib/trendTemplate rsScore) percentile-ranked 1–99 across the WHOLE global
// universe, per frame (daily / weekly / monthly). Reads only the Yahoo disk cache
// the nightly ADV job keeps full (server/advNightly.ts → yahooPrices), so it makes
// no network calls. Written per data mode to <modeDataDir>/rs-ratings.json, keyed by
// every symbol a page may hold for a row: global row id, FactSet listing, display
// symbol and Yahoo price symbol (uppercase).
import fs from "fs";
import path from "path";
import { loadGlobalUniverseRecords, fetchSymbolFor } from "./advNightly";
import { readCachedPrices } from "./yahooPrices";
import { modeDataDir } from "./dataMode";
import { displaySymbolOf } from "@shared/priceSymbol";
import { rsScore, rsPercentiles, toFrameBars, type TrendBar, type TrendFrame } from "@/lib/trendTemplate";

const FRAMES: TrendFrame[] = ["daily", "weekly", "monthly"];
/** A name whose cached prices end more than this many days before the newest is left out (stale / delisted). */
const STALE_DAYS = 10;
const RUN_HOUR_UTC = 9; // after the ADV run (07:20 UTC) has refreshed the cache

export interface RsRatingsFile {
  computedAt: string;
  /** Most recent price date across the universe. */
  asOf: string | null;
  /** Names ranked (per frame). */
  counts: Record<TrendFrame, number>;
  /** Names in the global file with no usable cached history. */
  missing: number;
  /** frame → symbol → RS 1–99. */
  ratings: Record<TrendFrame, Record<string, number>>;
}

const fileFor = () => path.join(modeDataDir(), "rs-ratings.json");

let running = false;
let lastError: string | null = null;

export function rsNightlyStatus() {
  const f = fileFor();
  let computedAt: string | null = null, asOf: string | null = null;
  try { const j = JSON.parse(fs.readFileSync(f, "utf8")); computedAt = j.computedAt; asOf = j.asOf; } catch { /* none yet */ }
  return { running, lastError, computedAt, asOf };
}

/** Read the current ratings (null until the first run). */
export function readRsRatings(): RsRatingsFile | null {
  try { return JSON.parse(fs.readFileSync(fileFor(), "utf8")) as RsRatingsFile; } catch { return null; }
}

const tick = () => new Promise<void>((r) => setImmediate(r));
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

export async function computeRsRatings(): Promise<RsRatingsFile | null> {
  if (running) return null;
  running = true;
  lastError = null;
  const t0 = Date.now();
  try {
    const records = loadGlobalUniverseRecords();
    // One score set per frame, keyed by fetch symbol (deduped); keys fan out at the end.
    const scores: Record<TrendFrame, Map<string, number>> = { daily: new Map(), weekly: new Map(), monthly: new Map() };
    const keysOf = new Map<string, Set<string>>();
    const lastDate = new Map<string, string>();
    let missing = 0, n = 0;
    for (const rec of records) {
      if (++n % 40 === 0) await tick();
      const sym = fetchSymbolFor(rec as any);
      if (!sym) { missing++; continue; }
      const keys = keysOf.get(sym) ?? new Set<string>();
      for (const k of [rec.ticker, (rec as any).fdsTicker, displaySymbolOf(rec as any), sym]) if (k) keys.add(String(k).toUpperCase());
      keysOf.set(sym, keys);
      if (scores.daily.has(sym) || lastDate.has(sym)) continue;
      const p = readCachedPrices(sym, 4 * 24 * 60 * 60 * 1000);
      if (!p || !p.dates?.length) { missing++; continue; }
      const closes = p.adjCloses?.length === p.dates.length ? p.adjCloses : p.closes;
      const bars: TrendBar[] = [];
      for (let i = 0; i < p.dates.length; i++) if (Number.isFinite(closes[i]) && closes[i] > 0) bars.push({ time: p.dates[i], close: closes[i] });
      if (!bars.length) { missing++; continue; }
      lastDate.set(sym, bars[bars.length - 1].time);
      for (const f of FRAMES) {
        const fb = f === "daily" ? bars : toFrameBars(bars, f);
        const s = rsScore(fb.map((b) => b.close), f);
        if (s != null) scores[f].set(sym, s);
      }
    }
    // Drop names whose prices stopped well before the rest (stale caches, delistings).
    const asOf = [...lastDate.values()].reduce((m, d) => (d > m ? d : m), "") || null;
    if (asOf) for (const [sym, d] of lastDate) if (daysBetween(d, asOf) > STALE_DAYS) for (const f of FRAMES) scores[f].delete(sym);
    const ratings = { daily: {}, weekly: {}, monthly: {} } as RsRatingsFile["ratings"];
    const counts = { daily: 0, weekly: 0, monthly: 0 } as RsRatingsFile["counts"];
    for (const f of FRAMES) {
      const pct = rsPercentiles(scores[f]);
      counts[f] = pct.size;
      for (const [sym, rs] of pct) for (const k of keysOf.get(sym) ?? [sym]) ratings[f][k] = rs;
    }
    const out: RsRatingsFile = { computedAt: new Date().toISOString(), asOf, counts, missing, ratings };
    const f = fileFor();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f + ".tmp", JSON.stringify(out));
    fs.renameSync(f + ".tmp", f);
    console.log(`[rs-nightly] ranked ${counts.daily} daily / ${counts.weekly} weekly / ${counts.monthly} monthly (missing ${missing}) as of ${asOf} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    return out;
  } catch (e: any) {
    lastError = e?.message ?? String(e);
    console.error("[rs-nightly] failed:", lastError);
    return null;
  } finally {
    running = false;
  }
}

function msUntilNextRun(): number {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), RUN_HOUR_UTC, 0, 0));
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
}

/** Daily at RUN_HOUR_UTC, plus a catch-up shortly after boot when the file is
 *  missing or over 20h old. Same production gate as the ADV job. */
export function scheduleNightlyRs(): void {
  if (process.env.NODE_ENV !== "production" && process.env.ADV_NIGHTLY !== "1") return;
  setTimeout(() => {
    const s = rsNightlyStatus();
    const age = s.computedAt ? Date.now() - Date.parse(s.computedAt) : Infinity;
    if (age > 20 * 60 * 60 * 1000) computeRsRatings().catch(() => {});
  }, 8 * 60 * 1000);
  const loop = () => { setTimeout(() => { computeRsRatings().catch(() => {}).finally(loop); }, msUntilNextRun()); };
  loop();
  console.log(`[rs-nightly] scheduled: catch-up in 8min if stale, then daily at ${RUN_HOUR_UTC}:00 UTC`);
}
