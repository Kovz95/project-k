/**
 * Projection of the fundamentals period tables onto the mode's daily axis
 * (docs/fundamentals-parser-plan.md, "Projection into ticker files").
 *
 * Every stored row becomes "<TICKER> · <row> (Q)" / "(FY)" in data/modes/<mode>/
 * tickers/<T>.json (a per-company series: the same row name on two companies
 * is two series) with one point per period, stamped on the first trading
 * day ON OR AFTER the date the market learned the number:
 *   1. the sheet's report-date row,
 *   2. else the first earnings date within 180 days after the period end —
 *      the checked print list (shared/reportedPrints: events.json dates
 *      confirmed against FMP's report history), never the raw workbook list,
 *      which goes stale and, parsed before 2026-11-30, holds spilled junk
 *      (a "print" every trading day from 2026-06-30 for DLR would have stamped
 *      Q2 on its period end, weeks before the market knew it),
 *   3. else period end + 60 days (quarters) / 75 days (years) — "knew it
 *      later, never earlier".
 * One companion series per cadence, "__fiscal_period_end (Q|FY)", carries the
 * calendar period end (YYYYMMDD) at the same indices for the transforms and
 * the Charts tooltip.
 *
 * The projection is derived data: it is rebuilt from the tables after every
 * market-data write (uploads, date removal, wipes) so a Replace that swaps
 * the ticker files, or a merge that rewrites one, never loses it.
 * `fundamentals-projection.json` remembers which keys were written last time
 * so a later run can strip them first (a metric removed from the tables, a
 * wiped mode).
 */
import fs from "fs";
import path from "path";
import { rleDecode, rleEncode, type RleArray } from "../realign";
import { yieldToLoop } from "../dataWriteLock";
import { companionSeriesName, type Cadence } from "@shared/fundamentalTransforms";
import { reportedPrintDates } from "@shared/reportedPrints";
import { earningsRowsForStamping } from "../earningsHistory";
import { listTables, readTable, seriesName, type Period, type PeriodTable } from "./store";

/** Checked earnings print dates per ticker (rule 2 above): the workbook list
 *  from events.json confirmed against FMP's report history (the cached rows;
 *  one fetch per name with none). The same rule as every client earnings marker. */
export async function reportedEarningsByTicker(tickers: readonly string[], events: Record<string, { earnings?: unknown[] }>): Promise<Map<string, string[]>> {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const out = new Map<string, string[]>();
  for (const t of tickers) {
    const rows = await earningsRowsForStamping(t).catch(() => []);
    out.set(t, reportedPrintDates(events[t]?.earnings ?? [], rows, today));
  }
  return out;
}

const MAX_REPORT_LAG_DAYS = 180;
const FALLBACK_LAG_DAYS: Record<Cadence, number> = { Q: 60, FY: 75 };

export interface ProjectionManifest {
  updatedAt: string;
  /** ticker → projected metric names (incl. companions) */
  keys: Record<string, string[]>;
}

export interface ProjectionStats {
  tickersProjected: number;
  seriesWritten: number;
  points: number;
  stampedBy: { row: number; earnings: number; lag: number };
  skippedPreHistory: number;
  skippedFuture: number;
  /** tables with no market-data file in this mode */
  waitingForMarketData: string[];
}

const manifestFile = (dataDir: string) => path.join(dataDir, "fundamentals-projection.json");

export function readProjectionManifest(dataDir: string): ProjectionManifest {
  try {
    const m = JSON.parse(fs.readFileSync(manifestFile(dataDir), "utf8"));
    return m && m.keys ? m : { updatedAt: "", keys: {} };
  } catch { return { updatedAt: "", keys: {} }; }
}

function readJSON<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function addDays(iso: string, days: number): string {
  return new Date(Date.parse(iso) + days * 86400000).toISOString().slice(0, 10);
}

/** First index with dates[i] >= target, or -1 when past the end. */
function firstIdxOnOrAfter(dates: string[], target: string): number {
  let lo = 0, hi = dates.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] < target) lo = mid + 1; else hi = mid;
  }
  return lo < dates.length ? lo : -1;
}

function stampFor(p: Period, cadence: Cadence, earnings: string[]): { date: string; by: "row" | "earnings" | "lag" } {
  if (p.reported) return { date: p.reported, by: "row" };
  const limit = addDays(p.end, MAX_REPORT_LAG_DAYS);
  for (const d of earnings) {
    if (d >= p.end && d <= limit) return { date: d, by: "earnings" };
  }
  return { date: addDays(p.end, FALLBACK_LAG_DAYS[cadence]), by: "lag" };
}

const yyyymmdd = (iso: string) => parseInt(iso.slice(0, 4) + iso.slice(5, 7) + iso.slice(8, 10), 10);

export interface StampedPeriod {
  label: string;
  end: string;
  reported: string | null;
  /** axis date the print sits on in this mode (null: before history / in the future) */
  print: string | null;
}

/** The periods of one table with the axis date each print was stamped on —
 *  the same rule as the projection, so a chip can name the period of any
 *  projected value by its date (GET /api/fundamentals/periods). */
export function stampedPeriods(table: PeriodTable, dates: string[], earnings: string[]): Record<Cadence, StampedPeriod[]> {
  const out = { Q: [], FY: [] } as Record<Cadence, StampedPeriod[]>;
  const sortedEarnings = earnings.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  for (const cad of ["Q", "FY"] as Cadence[]) {
    for (const p of table.periods[cad]) {
      let print: string | null = null;
      if (dates.length) {
        const s = stampFor(p, cad, sortedEarnings);
        if (s.date >= dates[0]) {
          const i = firstIdxOnOrAfter(dates, s.date);
          if (i >= 0) print = dates[i];
        }
      }
      out[cad].push({ label: p.label, end: p.end, reported: p.reported, print });
    }
  }
  return out;
}

/**
 * Rebuild the projection for one mode folder from the SHARED period tables
 * (data/fundamentals/ — one upload serves both modes). Caller holds the
 * data-write lock. Safe on an empty mode (no dates / tickers): nothing is
 * written.
 */
export async function projectFundamentals(dataDir: string, sharedDir: string = dataDir): Promise<ProjectionStats> {
  const stats: ProjectionStats = {
    tickersProjected: 0, seriesWritten: 0, points: 0,
    stampedBy: { row: 0, earnings: 0, lag: 0 }, skippedPreHistory: 0, skippedFuture: 0, waitingForMarketData: [],
  };
  const dates: string[] = readJSON(path.join(dataDir, "dates.json"), []);
  const events: Record<string, { earnings?: string[] }> = readJSON(path.join(dataDir, "events.json"), {});
  const reportDates = dates.length ? await reportedEarningsByTicker(listTables(sharedDir), events) : new Map<string, string[]>();
  const tickersFile = path.join(dataDir, "tickers.json");
  const metas: any[] = readJSON(tickersFile, []);
  const tickerDir = path.join(dataDir, "tickers");
  const prev = readProjectionManifest(dataDir);
  const tables = listTables(sharedDir);
  const next: ProjectionManifest = { updatedAt: new Date().toISOString(), keys: {} };

  // Tickers to touch: those with a table now, plus those projected last time.
  const touch = new Set<string>([...tables, ...Object.keys(prev.keys)]);
  const metaByTicker = new Map<string, any>(metas.map((m) => [m.ticker, m]));
  let metasChanged = false;

  for (const ticker of touch) {
    await yieldToLoop();
    const file = path.join(tickerDir, `${ticker}.json`);
    const table = tables.includes(ticker) ? readTable(sharedDir, ticker) : null;
    if (!fs.existsSync(file)) {
      if (table) stats.waitingForMarketData.push(ticker);
      continue;
    }
    let raw: Record<string, RleArray>;
    try { raw = JSON.parse(fs.readFileSync(file, "utf8")); } catch { continue; }
    const oldKeys = new Set(prev.keys[ticker] ?? []);
    let changed = false;
    for (const k of oldKeys) if (k in raw) { delete raw[k]; changed = true; }

    const written: string[] = [];
    if (table && dates.length) {
      const earnings = reportDates.get(ticker) ?? [];
      for (const cad of ["Q", "FY"] as Cadence[]) {
        const periods = table.periods[cad];
        if (!periods.length) continue;
        // period → axis index (later period end wins a shared trading day)
        const idxOf: (number | null)[] = periods.map((p) => {
          const s = stampFor(p, cad, earnings);
          if (s.date < dates[0]) { stats.skippedPreHistory++; return null; }
          const i = firstIdxOnOrAfter(dates, s.date);
          if (i < 0) { stats.skippedFuture++; return null; }
          stats.stampedBy[s.by]++;
          return i;
        });
        const companion: (number | null)[] = new Array(dates.length).fill(null);
        let any = false;
        for (let pi = 0; pi < periods.length; pi++) {
          const i = idxOf[pi];
          if (i == null) continue;
          companion[i] = yyyymmdd(periods[pi].end);
          any = true;
        }
        if (!any) continue;
        for (const metric of table.order) {
          const vals = table.values[metric]?.[cad];
          if (!vals || !vals.some((v) => v != null)) continue;
          const dense: (number | null)[] = new Array(dates.length).fill(null);
          let n = 0;
          for (let pi = 0; pi < periods.length; pi++) {
            const i = idxOf[pi], v = vals[pi];
            if (i == null || v == null) continue;
            dense[i] = v;
            n++;
          }
          if (!n) continue;
          const name = seriesName(table.ticker, metric, cad); // "<TICKER> · <row> (Q)": per-company series
          raw[name] = rleEncode(dense);
          written.push(name);
          stats.points += n;
        }
        const cname = companionSeriesName(cad);
        raw[cname] = rleEncode(companion);
        written.push(cname);
      }
    }
    if (written.length) {
      next.keys[ticker] = written;
      stats.tickersProjected++;
      stats.seriesWritten += written.length;
      changed = true;
    }
    if (changed) fs.writeFileSync(file, JSON.stringify(raw));

    // tickers.json metrics[]: projected metric names in, retired ones out;
    // the companions stay out of the picker list.
    const meta = metaByTicker.get(ticker);
    if (meta && Array.isArray(meta.metrics)) {
      const keep = meta.metrics.filter((m: string) => !oldKeys.has(m) && !written.includes(m));
      const add = written.filter((m) => !m.startsWith("__"));
      const nextMetrics = [...keep, ...add];
      if (nextMetrics.length !== meta.metrics.length || nextMetrics.some((m: string, i: number) => m !== meta.metrics[i])) {
        meta.metrics = nextMetrics;
        metasChanged = true;
      }
    }
  }
  if (metasChanged) fs.writeFileSync(tickersFile, JSON.stringify(metas, null, 2));
  if (tables.length || Object.keys(prev.keys).length) {
    fs.writeFileSync(manifestFile(dataDir), JSON.stringify(next));
  }
  if (stats.tickersProjected || stats.waitingForMarketData.length) {
    console.log(`[fundamentals] projected ${stats.seriesWritten} series / ${stats.points} points onto ${stats.tickersProjected} tickers`
      + (stats.waitingForMarketData.length ? ` (${stats.waitingForMarketData.length} waiting for market data)` : ""));
  }
  return stats;
}
