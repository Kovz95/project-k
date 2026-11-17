// Sigma-move detector — THE single definition of "a ±kσ day" (docs/sigma-analogs-plan.md).
//
// Pure (no fetch, no window) so it runs in Web Workers. eventSources' sigma
// branch calls this verbatim; lib/sigmaAnalogs.ts reuses it for the Sigma tab's
// "past moves". Math is the PriceAction port unchanged: daily % returns, z =
// (r − μ) / σ with μ/σ from the TRAILING window [i−w, i) (rolling) or the full
// history (full); strictly no look-ahead on the rolling basis.
//
// `sigmaMax` (optional) turns the floor into a band: fires when
// sigma ≤ |z| < sigmaMax (direction-aware). Undefined keeps floor semantics, so
// every existing study and saved condition is unchanged.

export type SigmaDirection = "either" | "up" | "down";
export type SigmaBasis = "rolling" | "full";

export interface SigmaDetectParams {
  sigma: number;
  sigmaMax?: number;
  sigmaWindow: number;
  sigmaDirection: SigmaDirection;
  sigmaBasis: SigmaBasis;
  /** Level-change scale (docs/metric-expansion-plan.md M3): when set, a day's move is
   *  (c − p) × level in the metric's unit instead of a % return. Absent = % returns. */
  level?: number;
}

export interface SigmaDetectResult {
  mask: boolean[];
  /** The day's % return where the mask fires (the study's trigger value). */
  value: (number | null)[];
  /** z-score of every bar that had a defined μ/σ (null before warm-up). */
  z: (number | null)[];
}

export function mean(arr: number[]): number {
  if (!arr.length) return 0;
  let s = 0;
  for (const v of arr) s += v;
  return s / arr.length;
}
export function stdDev(arr: number[], mu?: number): number {
  if (arr.length < 2) return 0;
  const m = mu ?? mean(arr);
  let s = 0;
  for (const v of arr) s += (v - m) * (v - m);
  return Math.sqrt(s / (arr.length - 1));
}

/** Trailing daily % returns aligned to the closes (index 0 = null). */
export function dailyReturns(closes: (number | null)[], level?: number): (number | null)[] {
  const n = closes.length;
  const rets: (number | null)[] = new Array(n).fill(null);
  for (let i = 1; i < n; i++) {
    const p = closes[i - 1], c = closes[i];
    // Level mode (a metric): level change × scale, no sign requirement.
    if (level != null) {
      if (p != null && c != null && Number.isFinite(p) && Number.isFinite(c)) rets[i] = (c - p) * level;
      continue;
    }
    if (p != null && c != null && Number.isFinite(p) && Number.isFinite(c) && p > 0) rets[i] = (c / p - 1) * 100;
  }
  return rets;
}

function fires(z: number, p: SigmaDetectParams): boolean {
  const absZ = Math.abs(z);
  const inBand = (a: number) => a >= p.sigma && (p.sigmaMax == null || a < p.sigmaMax);
  if (p.sigmaDirection === "either") return inBand(absZ);
  if (p.sigmaDirection === "up") return z > 0 && inBand(z);
  return z < 0 && inBand(-z);
}

export function detectSigmaMoves(closes: (number | null)[], p: SigmaDetectParams): SigmaDetectResult {
  const n = closes.length;
  const mask = new Array<boolean>(n).fill(false);
  const value = new Array<number | null>(n).fill(null);
  const z = new Array<number | null>(n).fill(null);
  const dailyRets = dailyReturns(closes, p.level);
  if (p.sigmaBasis === "full") {
    const finite = dailyRets.filter((v): v is number => v != null && Number.isFinite(v));
    if (finite.length < 30) return { mask, value, z };
    const mu = mean(finite), sigma = stdDev(finite, mu);
    if (!Number.isFinite(sigma) || sigma <= 0) return { mask, value, z };
    for (let i = 1; i < n; i++) {
      const v = dailyRets[i];
      if (v == null) continue;
      const zi = (v - mu) / sigma;
      z[i] = zi;
      if (fires(zi, p)) { mask[i] = true; value[i] = v; }
    }
  } else {
    const w = Math.max(10, Math.floor(p.sigmaWindow));
    for (let i = w + 1; i < n; i++) {
      const slice: number[] = [];
      for (let j = i - w; j < i; j++) {
        const v = dailyRets[j];
        if (v != null && Number.isFinite(v)) slice.push(v);
      }
      if (slice.length < Math.floor(w * 0.6)) continue;
      const mu = mean(slice), sigma = stdDev(slice, mu);
      if (!Number.isFinite(sigma) || sigma <= 0) continue;
      const v = dailyRets[i];
      if (v == null) continue;
      const zi = (v - mu) / sigma;
      z[i] = zi;
      if (fires(zi, p)) { mask[i] = true; value[i] = v; }
    }
  }
  return { mask, value, z };
}

/** Map sorted event dates onto bar indices: each date fires on the first bar
 *  at-or-after it (skipped entirely if beyond the last bar or before the
 *  first). Dedupes bars when several dates land on the same one. */
export function datesToBarIndices(eventDates: string[], barDates: string[]): number[] {
  const out: number[] = [];
  let j = 0;
  let last = -1;
  const sorted = [...eventDates].sort();
  const first = barDates[0];
  for (const d of sorted) {
    // Dates before the series start are dropped, not collapsed onto bar 0 —
    // otherwise a smeared condition manufactures phantom events at the start
    // of a short-history ticker.
    if (first !== undefined && d < first) continue;
    while (j < barDates.length && barDates[j] < d) j++;
    if (j >= barDates.length) break;
    if (j !== last) { out.push(j); last = j; }
  }
  return out;
}
