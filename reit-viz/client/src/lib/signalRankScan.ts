// Universal Screener › Live Signal Rank's scan, its list and its verdict (components/SignalRankPanel.tsx), moved as
// they stood so the connector's run (server/alerts/pageRuns.ts, research-signal-rank) answers what the panel shows.
// The kernel is lib/signalRank (walk-forward + Validate), the per-stock compute lib/signalRankRun.
import type { SweepPool } from "@/lib/sweepPool";
import { buildSingleBundle, resampleBundle } from "@/lib/universalSweep";
import { holidayCalendarFor } from "@shared/usMarketCalendar";
import { srScore, type SRCfg, type SRRankBy, type SRTicker, type SRValidateResult } from "@/lib/signalRank";
import { computeTicker, srSignalIds } from "@/lib/signalRankRun";

export const pct = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
export const f2 = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));

/** The screener's enabled signals the rank uses: the audited price/volume ones among them. */
export function srIdsOf(enabledSignalIds: string[]): string[] {
  const ok = new Set(srSignalIds(true)); return enabledSignalIds.filter((id) => ok.has(id));
}

/** The panel's run: each stock's bars (weekly: completed weeks), then its walk-forward, on the pool (inline where
 *  there's no worker), four or more at a time. A stock without enough history is missing. */
export async function scanSignalRank(
  a: { tickers: string[]; cfg: SRCfg; ids: string[]; minYears: number },
  o: { pool: SweepPool; isCancelled: () => boolean; onProgress: (p: [number, number]) => void },
): Promise<{ out: SRTicker[]; missing: string[]; error: string | null }> {
  const { tickers, cfg, ids, minYears } = a;
  const pool = o.pool;
  const out: SRTicker[] = [], missing: string[] = []; let error: string | null = null; const queue = [...tickers]; let done = 0;
  const minBars = Math.max(504, Math.round(minYears * 252));
  try {
    await Promise.all(Array.from({ length: Math.min(Math.max(pool.size, 4), queue.length) }, async () => {
      while (queue.length && !o.isCancelled()) {
        const t = queue.shift()!;
        try {
          const b0 = await buildSingleBundle(t, minBars, []);
          // Weekly: completed weeks only (the forming week is dropped), as the sweep's weekly bars.
          const b = b0 && cfg.bars === "weekly" ? resampleBundle(b0, "weekly", holidayCalendarFor(t)) : b0;
          if (b && !o.isCancelled()) { const r = await pool.run<SRTicker>({ type: "run", payload: { bundle: b, cfg, signalIds: ids } }, async () => computeTicker(b, cfg, ids)); if (r) out.push(r); else missing.push(t); }
          else if (!b) missing.push(t);
        } catch { missing.push(t); }
        o.onProgress([++done, tickers.length]);
      }
    }));
  } catch (e: any) { error = e?.message ?? "Run failed"; }
  return { out, missing, error };
}

/** Today's list: stocks with a live pick, by the rank-by stat (unscored last), then the latest training t. */
export function rankSignalRows(rows: SRTicker[], by: SRRankBy, minRec: number): Array<{ r: SRTicker; s: number | null }> {
  return rows.filter((r) => r.now.pick).map((r) => ({ r, s: srScore(r.now.rec, r.now.pick, by, minRec) }))
    .sort((a, b) => (b.s ?? -Infinity) - (a.s ?? -Infinity) || (b.r.now.pick!.t - a.r.now.pick!.t));
}

/** The Validate box's verdict. */
export function signalRankVerdict(val: SRValidateResult | null): string {
  return !val ? "" : val.ic.t == null ? "Too few stocks with live picks per month-end to judge."
      : val.ic.t >= 2 ? `The walk-forward record ranks the live signals: IC t ${val.ic.t.toFixed(2)}, top-minus-bottom ${pct(val.tmb.mean)} per pick (t ${f2(val.tmb.t)}).`
      : `The walk-forward record doesn't rank which live signals pay (IC t ${val.ic.t.toFixed(2)}).${(val.all.t ?? 0) >= 2 ? ` Acting on every pick did pay (${pct(val.all.mean)}, t ${f2(val.all.t)}).` : (val.all.t ?? 0) <= -2 ? ` Acting on every pick LOST money (${pct(val.all.mean)}, t ${f2(val.all.t)}).` : ` Acting on every pick was about flat (${pct(val.all.mean)}, t ${f2(val.all.t)}).`}`;
}
