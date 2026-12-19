/**
 * Correlation dislocation / pairs scanner — five modes for long/short idea
 * generation, all client-side:
 *
 *  crossTF    One timeframe's rolling correlation broke from its own history
 *             while another timeframe stays in line (1H / D / W).
 *  breakdown  Daily-only: typically-correlated pairs whose CURRENT rolling ρ
 *             collapsed below its own history and is still falling.
 *  spreadZ    The true reconvergence screen: correlation INTACT, but the
 *             log-price spread is at a multi-sigma extreme vs its own history,
 *             gated on the spread actually being mean-reverting (DF test).
 *  recoupling Previously broken pairs whose correlation is healing (ρ z still
 *             depressed but Δρ turning up) — entry timing for reconvergence.
 *  idio       Single names decoupling from their subindustry peer group:
 *             average peer correlation collapsed vs history; the relative
 *             return direction frames a LONG or SHORT candidate.
 *
 * Direction evidence computed for every pair row:
 *  - spread mean-reversion (Dickey-Fuller t-stat on the log ratio) + half-life
 *  - per-leg "who moved" z-scores (window return vs that leg's own history)
 * Suggestions are evidence-aware: reversion framing only when the spread has
 * a statistical basis to revert; otherwise the row points at the abnormal leg.
 *
 * Hourly legs (crossTF only) use the cached FMP-depth intraday store.
 */


import { resolveSeriesDataStatic, DataPoint } from "./macroStatic";
import { fetchIntradayBars } from "./fetchIntradayBars";
import { downsampleSeries, finishedPeriods } from "./chartFrequency";
import {
  alignKeyed, idioGroupRows, legMoveStats, logReturnsKeyed, scanPairRow,
  type DislocationRow, type DislocationScanResult, type IdioRow, type LegAligner, type ScanMode, type ScanParams, type ScanLeg, type ScanTF,
} from "./dislocKernel";

export type { ScanTF, ScanMode, TFScanStat, DislocationRow, IdioRow, DislocationScanResult } from "./dislocKernel";

export interface DislocationScanOptions {
  tickers: string[];
  /** ticker → subindustry (etc.) metadata; required for idio mode grouping. */
  tickerMeta?: { ticker: string; subindustry?: string }[];
  /** Rolling window in bars of each timeframe. */
  window?: number;
  /** Main threshold: dislocation |z| (crossTF/breakdown/recoupling/idio) or
   *  spread |z| (spreadZ). */
  zThreshold?: number;
  /** crossTF: anchor TF |z| ceiling. spreadZ: correlation-intact |z| ceiling. */
  anchorThreshold?: number;
  /** Minimum daily history mean ρ for a pair to be "typically correlated". */
  minBaselineCorr?: number;
  mode?: ScanMode;
  /** Bars used for the recent-corr-change (Δρ) measure. Default 20. */
  slopeBars?: number;
  /** Base timeframe of breakdown / spreadZ / recoupling (lib/dislocKernel ScanParams.baseTf). */
  baseTf?: "daily" | "weekly";
  signal?: AbortSignal;
  onProgress?: (done: number, total: number, phase: "load" | "scan") => void;
  /** Replaces the series loader. Tests use it. */
  loadDaily?: (ticker: string) => Promise<DataPoint[]>;
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, i: number) => Promise<R>
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

// ── Scanner ──────────────────────────────────────────────────────────────────

interface TickerData extends ScanLeg {
  rets: Record<ScanTF, { t: string; v: number }[]>;
  retMaps: Record<ScanTF, Map<string, number>>;
  /** Daily LOG prices, keyed (for spread analytics). */
  logPx: { t: string; v: number }[];
  logPxMap: Map<string, number>;
}

const mapAligner: LegAligner<TickerData> = {
  rets: (a, b, tf) => alignKeyed(a.rets[tf], b.retMaps[tf]),
  px: (a, b) => alignKeyed(a.logPx, b.logPxMap),
  tail: (a, tf, k) => {
    const rets = a.rets[tf];
    let s = 0;
    for (let m = Math.max(0, rets.length - k); m < rets.length; m++) s += rets[m].v;
    return s;
  },
};

export async function runDislocationScan(opts: DislocationScanOptions): Promise<DislocationScanResult> {
  const {
    tickers,
    tickerMeta = [],
    window = 60,
    zThreshold = 1.5,
    anchorThreshold = 0.75,
    minBaselineCorr = 0.3,
    mode = "crossTF",
    slopeBars = 20,
    signal,
    onProgress,
    loadDaily,
  } = opts;
  const t0 = performance.now();
  const uniq = [...new Set(tickers)].filter(Boolean);
  const totalPairs = (uniq.length * (uniq.length - 1)) / 2;
  if (uniq.length < 2) throw new Error("Need at least 2 tickers to scan.");

  // ── Phase 1: load per-ticker series ──
  let loaded = 0;
  const data: (TickerData | null)[] = await mapLimit(uniq, 6, async (ticker) => {
    throwIfAborted(signal);
    try {
      const daily = await (loadDaily ? loadDaily(ticker) : resolveSeriesDataStatic(`${ticker}:close`));
      if (!daily || daily.length < window + 40) return null;
      // Finished weeks only (F1): the scan's weekly ρ is the last finished week's, as an alert would read it.
      const weekly = finishedPeriods(downsampleSeries(daily as DataPoint[], "weekly"), "weekly", (daily as DataPoint[]).slice(-60).map((p) => String(p.time)));
      let hourlyPts: { time: string; value: number }[] = [];
      if (mode === "crossTF") {
        try {
          const bars = await fetchIntradayBars(ticker);
          hourlyPts = (bars || [])
            .filter((b) => Number.isFinite(b.close))
            .map((b) => ({ time: String(b.time), value: b.close }));
        } catch { /* no intraday — hourly leg unavailable for this ticker */ }
      }
      const rets: TickerData["rets"] = {
        hourly: logReturnsKeyed(hourlyPts),
        daily: logReturnsKeyed(daily as DataPoint[]),
        weekly: logReturnsKeyed(weekly as DataPoint[]),
      };
      const retMaps: TickerData["retMaps"] = {
        hourly: new Map(rets.hourly.map((p) => [p.t, p.v])),
        daily: new Map(rets.daily.map((p) => [p.t, p.v])),
        weekly: new Map(rets.weekly.map((p) => [p.t, p.v])),
      };
      const logPx = (daily as DataPoint[])
        .filter((p) => Number.isFinite(p.value) && p.value > 0)
        .map((p) => ({ t: p.time, v: Math.log(p.value) }));
      const lm = legMoveStats(rets.daily, window);
      return {
        ticker,
        rets,
        retMaps,
        logPx,
        logPxMap: new Map(logPx.map((p) => [p.t, p.v])),
        hasHourly: rets.hourly.length >= window + 30,
        legZ: lm.z,
        legWindowRet: lm.lastRet,
      };
    } catch {
      return null;
    } finally {
      loaded++;
      onProgress?.(loaded, uniq.length, "load");
    }
  });
  throwIfAborted(signal);

  const good = data.filter((d): d is TickerData => d !== null);
  const skipped = { noHourly: 0, shortHistory: 0 };
  const params: ScanParams = { mode, window, zThreshold, anchorThreshold, minBaselineCorr, slopeBars, ...(opts.baseTf === "weekly" ? { baseTf: "weekly" as const } : {}) };

  // ── Idio mode: names decoupling from their subindustry peer group ──
  if (mode === "idio") {
    const subOf = new Map(tickerMeta.map((m) => [m.ticker, m.subindustry || ""]));
    const groups = new Map<string, TickerData[]>();
    for (const d of good) {
      const g = subOf.get(d.ticker) || "";
      if (!g) continue;
      const arr = groups.get(g);
      if (arr) arr.push(d);
      else groups.set(g, [d]);
    }
    const idioRows: IdioRow[] = [];
    let doneGroups = 0;
    const groupList = [...groups.entries()].filter(([, mem]) => mem.length >= 4);
    for (const [group, members] of groupList) {
      throwIfAborted(signal);
      doneGroups++;
      onProgress?.(doneGroups, groupList.length, "scan");
      await new Promise((r) => setTimeout(r, 0));
      idioRows.push(...idioGroupRows(group, members, mapAligner, params));
    }
    idioRows.sort((a, b) => b.score - a.score);
    idioRows.forEach((r, idx) => { r.rank = idx + 1; });
    return {
      mode,
      rows: [],
      idioRows,
      totalPairs,
      scannedPairs: 0,
      tickers: good.length,
      window,
      durationMs: Math.round(performance.now() - t0),
      skipped,
    };
  }

  // ── Pair modes ──
  const rows: DislocationRow[] = [];
  let done = 0;
  const pairTotal = (good.length * (good.length - 1)) / 2;
  for (let i = 0; i < good.length; i++) {
    for (let j = i + 1; j < good.length; j++) {
      done++;
      if (done % 250 === 0) {
        onProgress?.(done, pairTotal, "scan");
        await new Promise((r) => setTimeout(r, 0));
        throwIfAborted(signal);
      }
      const row = scanPairRow(good[i], good[j], mapAligner, params, skipped);
      if (row) rows.push(row);
    }
  }
  onProgress?.(pairTotal, pairTotal, "scan");

  rows.sort((a, b) => b.score - a.score);
  rows.forEach((r, idx) => { r.rank = idx + 1; });

  return {
    mode,
    rows,
    idioRows: [],
    totalPairs,
    scannedPairs: pairTotal,
    tickers: good.length,
    window,
    durationMs: Math.round(performance.now() - t0),
    skipped,
  };
}

export function dislocationScanToCsv(result: DislocationScanResult): string {
  if (result.mode === "idio") {
    const header = [
      "rank", "ticker", "subindustry", "peers", "hist_avg_corr", "cur_avg_corr", "z", "pctile", "rel_ret", "side", "score",
    ].join(",");
    const lines = result.idioRows.map((r) => [
      r.rank, r.ticker, `"${r.group}"`, r.peers, r.histAvgCorr.toFixed(4), r.curAvgCorr.toFixed(4),
      r.z.toFixed(3), r.pct.toFixed(1), r.relRet.toFixed(4), `"${r.side}"`, r.score.toFixed(3),
    ].join(","));
    return [header, ...lines].join("\n");
  }
  const header = [
    "rank", "a", "b", "hist_daily_corr", "kind", "worst_tf", "anchor_tf", "z_gap", "corr_delta",
    "spread_z", "spread_mr", "spread_half_life", "leg_z_a", "leg_z_b",
    "hourly_rho", "hourly_z", "daily_rho", "daily_z", "weekly_rho", "weekly_z",
    "spread_ret", "leader", "laggard", "suggestion", "score",
  ].join(",");
  const lines = result.rows.map((r) => [
    r.rank, r.a, r.b, r.histCorr.toFixed(4), r.kind, r.worstTF, r.anchorTF, r.zGap.toFixed(3),
    r.corrDelta != null ? r.corrDelta.toFixed(4) : "",
    r.spreadZ != null ? r.spreadZ.toFixed(2) : "", r.spreadMR ? "yes" : "no",
    r.spreadHalfLife != null ? r.spreadHalfLife : "",
    r.legZA != null ? r.legZA.toFixed(2) : "", r.legZB != null ? r.legZB.toFixed(2) : "",
    r.tf.hourly ? r.tf.hourly.last.toFixed(4) : "", r.tf.hourly ? r.tf.hourly.z.toFixed(3) : "",
    r.tf.daily ? r.tf.daily.last.toFixed(4) : "", r.tf.daily ? r.tf.daily.z.toFixed(3) : "",
    r.tf.weekly ? r.tf.weekly.last.toFixed(4) : "", r.tf.weekly ? r.tf.weekly.z.toFixed(3) : "",
    r.spreadRet.toFixed(4), r.leader, r.laggard, `"${r.suggestion}"`, r.score.toFixed(3),
  ].join(","));
  return [header, ...lines].join("\n");
}
