// Guard for sparse, step-held metric series (docs/metric-expansion-plan.md §1.5).
//
// A metric can update daily (price, multiples), semi-monthly (short interest),
// monthly (macro prints) or quarterly (fundamentals). Seasonality and σ studies on
// a series that changes four times a year mostly measure the reporting calendar,
// and σ of a step-held series is ≈ 0 with spikes. So every expanded analysis asks
// densityGate() first and shows its reason next to the picker.
//
// Frequency is measured on the dates the value CHANGES, so a quarterly print
// forward-filled onto every trading day still reads as quarterly.

export type UpdateFreq = "daily" | "semi-monthly" | "monthly" | "quarterly";

export interface DensityInfo {
  freq: UpdateFreq;
  /** Median calendar days between value changes (NaN when < 2 changes). */
  medianGapDays: number;
  /** Stored points in the window. */
  points: number;
  /** Consecutive stored pairs whose value moved / all consecutive pairs (0..1). */
  nonZeroShare: number;
  /** Count of consecutive stored pairs whose value moved. */
  nonZeroChanges: number;
}

export type GateKind = "seasonal" | "sigma" | "monthly-view";
export type GateVerdict = "allow" | "warn" | "block";
export interface GateResult { verdict: GateVerdict; reason: string; info: DensityInfo }

export const FREQ_LABEL: Record<UpdateFreq, string> = {
  daily: "Daily",
  "semi-monthly": "Semi-monthly",
  monthly: "Monthly",
  quarterly: "Quarterly or sparser",
};

/** Below this share of non-zero changes a series is step-held enough to warn about. */
export const MIN_NONZERO_SHARE = 0.5;
/** σ needs at least this many non-zero changes in its lookback (§3.6). */
export const SIGMA_MIN_NONZERO = 60;

const DAY_MS = 86_400_000;
const dayNum = (t: string): number => Math.round(Date.parse(t.slice(0, 10) + "T00:00:00Z") / DAY_MS);

function median(a: number[]): number {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Calendar-day gap → frequency class. Weekly series (≈ 7 days) fall in "semi-monthly". */
export function freqFromGap(gapDays: number): UpdateFreq {
  if (!Number.isFinite(gapDays)) return "quarterly";
  if (gapDays <= 5) return "daily";
  if (gapDays <= 20) return "semi-monthly";
  if (gapDays <= 45) return "monthly";
  return "quarterly";
}

/** Classify a {time, value} series (any order; non-finite values ignored). */
export function classifyDensity(series: ReadonlyArray<{ time: string; value: number }>): DensityInfo {
  const pts = series
    .filter((p) => p && typeof p.time === "string" && Number.isFinite(p.value) && Number.isFinite(dayNum(p.time)))
    .map((p) => ({ d: dayNum(p.time), v: p.value }))
    .sort((a, b) => a.d - b.d);
  let nonZero = 0;
  const changeDays: number[] = [];
  for (let i = 0; i < pts.length; i++) {
    if (i === 0) { changeDays.push(pts[0].d); continue; }
    if (pts[i].v !== pts[i - 1].v) { nonZero++; changeDays.push(pts[i].d); }
  }
  const gaps: number[] = [];
  for (let i = 1; i < changeDays.length; i++) gaps.push(changeDays[i] - changeDays[i - 1]);
  const medianGapDays = median(gaps);
  const pairs = Math.max(0, pts.length - 1);
  return {
    freq: freqFromGap(medianGapDays),
    medianGapDays,
    points: pts.length,
    nonZeroShare: pairs ? nonZero / pairs : 0,
    nonZeroChanges: nonZero,
  };
}

/**
 * Can this analysis run on the series?
 *   seasonal / sigma on a quarterly-or-sparser series   → block (reporting calendar)
 *   monthly series                                       → monthly views only (block elsewhere)
 *   sigma with < 60 non-zero changes                     → block (σ ≈ 0, then spikes)
 *   monthly view, anything not quarterly                 → allow (it samples month-ends)
 *   semi-monthly (short interest) in seasonal / sigma    → warn
 *   < 50% non-zero changes (seasonal / sigma)            → warn
 *   otherwise                                            → allow
 */
/** Sigma's non-zero-change floor for a window of `bars` steps: 60% of the window, at least 15,
 *  at most SIGMA_MIN_NONZERO (60). A fixed 60 refused every metric on the 30/60-day lookbacks. */
export function sigmaMinChanges(bars: number): number {
  return Math.max(15, Math.min(SIGMA_MIN_NONZERO, Math.floor(0.6 * Math.max(0, bars))));
}

export function densityGate(kind: GateKind, series: ReadonlyArray<{ time: string; value: number }> | DensityInfo, opts: { minNonZero?: number } = {}): GateResult {
  const info: DensityInfo = Array.isArray(series) ? classifyDensity(series) : (series as DensityInfo);
  const pct = Math.round(info.nonZeroShare * 100);
  if (info.nonZeroChanges < 2) return { verdict: "block", reason: "The series barely changes in this window, so there is nothing to measure.", info };
  if (info.freq === "quarterly") {
    return { verdict: "block", reason: "This series updates quarterly or less often, so a calendar or σ study would mostly reflect the reporting calendar.", info };
  }
  if (info.freq === "monthly" && kind !== "monthly-view") {
    return { verdict: "block", reason: "This series updates monthly, so it can only be studied in monthly views.", info };
  }
  // A monthly view samples month-ends, so a daily / semi-monthly / monthly series is
  // fine there however step-held it is day to day.
  if (kind === "monthly-view") return { verdict: "allow", reason: "", info };
  const sigmaMin = opts.minNonZero ?? SIGMA_MIN_NONZERO;
  if (kind === "sigma" && info.nonZeroChanges < sigmaMin) {
    return { verdict: "block", reason: `Only ${info.nonZeroChanges} non-zero changes in the lookback (need ${sigmaMin}); σ of a step-held series is near zero and then spikes.`, info };
  }
  if (info.freq === "semi-monthly") {
    return { verdict: "warn", reason: "This series updates about twice a month (like short interest), so short windows see few real changes.", info };
  }
  if (info.nonZeroShare < MIN_NONZERO_SHARE) {
    return { verdict: "warn", reason: `Only ${pct}% of steps change the value; results lean on a few moves.`, info };
  }
  return { verdict: "allow", reason: "", info };
}
