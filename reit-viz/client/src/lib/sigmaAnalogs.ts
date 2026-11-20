// Sigma analogs — "it's making a 3σ move today; what happened the last times?"
// (docs/sigma-analogs-plan.md §1.1). Pure and worker-safe: sigmaDetect for the
// events, eventStudy for the forward-return statistics.
//
// Conventions: z is the Sigma tab's signed σ-move for TODAY; analog events are
// close-to-close days (today's live bar is never an event — it has no forward
// returns and the series handed in should end at the last CLOSE). Forward
// returns are simple %, measured from the event close.
import { runEventStudy, type EventBundle, type EventEntry, type HorizonStats } from "./eventStudy";
import { detectSigmaMoves, datesToBarIndices } from "./sigmaDetect";

export type AnalogMatch = "band" | "atLeast";
export type AnalogDirection = "same" | "either";
export type AnalogEarnings = "none" | "pm1d";

export interface SigmaAnalogQuery {
  /** Today's signed σ-move (Sigma-tab definition). */
  z: number;
  /** Trailing σ window in bars (the tab's lookback). */
  window: number;
  match: AnalogMatch;
  /** Half-width of the band around |z| (default 0.5σ). The band is never
   *  narrower than 1σ in total and its lower edge never drops below 1σ. */
  bandWidth: number;
  direction: AnalogDirection;
  excludeEarnings: AnalogEarnings;
  /** Consecutive qualifying days within this many bars count once (first day). */
  minGap: number;
  horizons: number[];
  /** A metric in level mode (docs/metric-expansion-plan.md M3): moves and forward changes
   *  are level changes × this scale (bp for a yield). Absent = % returns (price). */
  level?: number;
}

/** Forward horizons in bars per bar size, calendar-matched (frequency plan F3 #10): daily next
 *  day / 1 week / 1 month, weekly next week / 1 month / 1 quarter, monthly next month / 1 quarter /
 *  1 year. The three slots back the Live columns keyed analog1 / analog5 / analog20. */
export const ANALOG_HORIZONS: Record<"daily" | "weekly" | "monthly", number[]> = { daily: [1, 5, 20], weekly: [1, 4, 13], monthly: [1, 3, 12] };
/** The Live column key of each horizon slot (persisted sort / filter keys — never change). */
export const ANALOG_SLOT_KEYS = [1, 5, 20] as const;

export const DEFAULT_ANALOG_QUERY: Omit<SigmaAnalogQuery, "z" | "window"> = {
  match: "band", bandWidth: 0.5, direction: "same", excludeEarnings: "pm1d", minGap: 3, horizons: [1, 5, 20],
};

export interface ContinuationStat { h: number; pSameSign: number | null; n: number }

export interface SigmaAnalogResult {
  /** Resolved band: [lo, hi) in |σ|; hi = null for "at least". */
  lo: number;
  hi: number | null;
  direction: "up" | "down" | "either";
  n: number;
  /** Count before the earnings exclusion (equals n when exclusion is off). */
  nAll: number;
  events: Array<EventEntry & { z: number; earnings: boolean }>;
  stats: HorizonStats[];
  baseline: HorizonStats[];
  /** Share of forward moves with TODAY's sign, per horizon (null when z is 0 or n is 0). */
  continuation: ContinuationStat[];
  avgPath: Array<{ day: number; cumret: number; n: number }>;
  thin: boolean;
  lastEvent: string | null;
}

export const THIN_N = 8;

/** Band edges for today's |z|: the analog set a trader means by "this type of move". */
export function analogBand(z: number, q: Pick<SigmaAnalogQuery, "match" | "bandWidth">): { lo: number; hi: number | null } {
  const a = Math.abs(z);
  if (q.match === "atLeast") return { lo: Math.max(1, Math.floor(a * 10) / 10), hi: null };
  const half = Math.max(0.5, q.bandWidth);
  const lo = Math.max(1, Math.round((a - half) * 10) / 10);
  const hi = Math.round(Math.max(lo + 1, a + half) * 10) / 10;
  return { lo, hi };
}

export function runSigmaAnalogs(bundle: EventBundle, q: SigmaAnalogQuery, earningsDates?: string[]): SigmaAnalogResult {
  const { lo, hi } = analogBand(q.z, q);
  const direction: "up" | "down" | "either" = q.direction === "either" || q.z === 0 ? "either" : q.z > 0 ? "up" : "down";
  const det = detectSigmaMoves(bundle.closes, {
    sigma: lo, sigmaMax: hi ?? undefined, sigmaWindow: q.window, sigmaDirection: direction, sigmaBasis: "rolling",
    ...(q.level != null ? { level: q.level } : {}),
  });

  // Earnings bars (±1) to strike / drop.
  const earningsBars = new Set<number>();
  if (earningsDates?.length) {
    for (const i of datesToBarIndices(earningsDates, bundle.dates)) { earningsBars.add(i - 1); earningsBars.add(i); earningsBars.add(i + 1); }
  }

  // Collapse clusters: a qualifying day within minGap bars of the previous kept
  // event belongs to the same episode.
  const hits: Array<{ idx: number; val: number }> = [];
  const flags: boolean[] = [];
  let lastKept = -Infinity;
  const n = bundle.closes.length;
  for (let i = 0; i < n; i++) {
    if (!det.mask[i]) continue;
    if (i - lastKept <= Math.max(0, q.minGap)) continue;
    lastKept = i;
    const onEarnings = earningsBars.has(i);
    if (q.excludeEarnings === "pm1d" && onEarnings) { flags.push(true); continue; }
    hits.push({ idx: i, val: det.value[i] ?? 0 });
    flags.push(onEarnings);
  }
  const nAll = flags.length;

  const study = runEventStudy(bundle, hits, q.level != null ? { horizons: q.horizons, level: q.level } : { horizons: q.horizons });
  const events = study.events.map((e) => ({ ...e, z: det.z[e.dateIdx] ?? 0, earnings: earningsBars.has(e.dateIdx) }));

  const sign = Math.sign(q.z);
  const continuation: ContinuationStat[] = q.horizons.map((h) => {
    let same = 0, cnt = 0;
    for (const e of events) { const f = e.fwd[h]; if (f == null) continue; cnt++; if (sign !== 0 && Math.sign(f) === sign) same++; }
    return { h, pSameSign: cnt && sign !== 0 ? same / cnt : null, n: cnt };
  });

  return {
    lo, hi, direction,
    n: events.length, nAll,
    events, stats: study.stats, baseline: study.baseline, continuation, avgPath: study.avgPath,
    thin: events.length < THIN_N,
    lastEvent: events.length ? events[events.length - 1].date : null,
  };
}

// ── Batch (worker payload; the page's inline fallback calls the same function) ──
export interface SigmaAnalogItem { key: string; bundle: EventBundle; query: SigmaAnalogQuery; earnings?: string[] }
export interface SigmaAnalogBatch { items: SigmaAnalogItem[] }
export type SigmaAnalogBatchResult = Array<{ key: string; result: SigmaAnalogResult | null; error?: string }>;
export function runSigmaAnalogBatch(batch: SigmaAnalogBatch): SigmaAnalogBatchResult {
  return batch.items.map((it) => {
    try { return { key: it.key, result: runSigmaAnalogs(it.bundle, it.query, it.earnings) }; }
    catch (err: any) { return { key: it.key, result: null, error: err?.message ?? String(err) }; }
  });
}

/** Cache / dedupe key: the 0.1σ bucket of |z| plus every query knob, so a quote
 *  tick that moves 2.93σ → 2.96σ reuses the result and 2.96 → 3.01 recomputes. */
export function analogQueryKey(ticker: string, q: SigmaAnalogQuery): string {
  const zb = Math.round(Math.abs(q.z) * 10);
  const dir = q.direction === "either" ? "e" : q.z >= 0 ? "u" : "d";
  return `${ticker}|${q.window}|${q.match}|${q.bandWidth}|${dir}|${q.excludeEarnings}|${q.minGap}|${zb}|${q.horizons.join(",")}${q.level != null ? `|L${q.level}` : ""}`;
}
