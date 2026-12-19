// Bars for one Analogs rank / peer row, from raw daily prices: a name as the
// study loads it, or a pair as the study builds its ratio (lib/analogPair). Pure
// and worker-safe, so a pair set's ratios are built one at a time in the worker
// from each leg's prices (loaded once on the main thread, lib/analogRankLoad)
// instead of holding thousands of ratio series in memory.
import { downsampleOhlc, downsampleSeries, finishedPeriods } from "@/lib/chartFrequency";
import { ratioOhlcv } from "@/lib/analogPair";
import type { PairLeg } from "@/lib/analogPairSet";
import type { OhlcBar } from "@/lib/indicators";
import type { RankName } from "@/lib/analogRank";

export type RankFreq = "daily" | "weekly" | "monthly";
export interface RawPx { dates: string[]; opens: number[]; highs: number[]; lows: number[]; closes: number[]; adjCloses: number[] }

/** Most pairs one rank or peer run takes (every pair of ~63 names). */
export const MAX_PAIR_RUN = 2000;
/** Validate holds every series at once and reruns each month-end, so far fewer. */
export const MAX_PAIR_VALIDATE = 150;

/** The study's bars: cut at the as-of date, resampled like the page, prices = adjusted closes on the same bars. */
export function buildRankName(id: string, label: string, r: RawPx, freq: RankFreq, asOf: string): RankName | null {
  const { dates, opens: o, highs: h, lows: l, closes: c, adjCloses: adj } = r;
  const keep = asOf ? dates.filter((d) => d <= asOf).length : dates.length;
  const daily: OhlcBar[] = [];
  const adjPts: { time: string; value: number }[] = [];
  for (let i = 0; i < keep; i++) {
    if (!(c[i] > 0) || !(adj[i] > 0)) continue;
    daily.push({ time: dates[i], open: o[i] || c[i], high: h[i] || c[i], low: l[i] || c[i], close: c[i] });
    adjPts.push({ time: dates[i], value: adj[i] });
  }
  if (daily.length < 30) return null;
  // Finished weeks or months only, as of the run's day (F1).
  const days = daily.map((b) => String(b.time));
  const bars = freq === "daily" ? daily : finishedPeriods(downsampleOhlc(daily, freq), freq, days, asOf);
  const on = freq === "daily" ? adjPts : finishedPeriods(downsampleSeries(adjPts, freq), freq, days, asOf);
  return { id, label, bars, prices: bars.map((b, i) => on[i]?.value ?? b.close) };
}

/** A pair's ratio bars, or why it can't be built. */
export function buildPairName(p: PairLeg, raw: Record<string, RawPx>, freq: RankFreq, asOf: string): { name: RankName } | { skip: string } {
  const a = raw[p.a], b = raw[p.b];
  if (!a || !b) return { skip: `${p.label} (no prices for ${!a ? p.a : p.b})` };
  const name = buildRankName(p.label, p.label, ratioOhlcv(a, b), freq, asOf);
  return name ? { name } : { skip: p.label };
}
