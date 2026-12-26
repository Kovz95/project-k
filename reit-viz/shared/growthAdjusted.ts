// Growth-adjusted valuation metrics (docs/frequency-coverage-plan.md Part B, V1).
//
// PEG-style multiples normalise a valuation by how fast the estimate is growing. Two forms:
//   • "PEG (P/FFO, NTM)" = P/FFO on the next-twelve-month estimate ÷ NTM growth in percent
//     (15× at 5% growth = 3.0). Blank below 1% growth: the ratio explodes near zero and flips sign
//     below it, so those days have no reading rather than a meaningless one. Lower = cheaper.
//   • "FFO yield + growth (NTM)" = NTM FFO yield + NTM growth (decimal; 6.7% + 4.4% = 11.1%), a
//     total-return proxy that works for low or negative growth. Higher = cheaper.
// AFFO twins of both.
//
// Versus the name's OWN history, adjusted for its growth (Part B V2 / V3):
//   • "P/FFO vs own growth fit z (NTM)": over the trailing 5 years, fit ln(P/FFO NTM) = a + b·growth
//     on the name's own days; today's residual in units of the fit's residual σ. +1.5 = priced richer
//     than this stock has historically been priced AT THIS GROWTH RATE. The slope is held at ≥ 0
//     (a name whose multiple FELL with growth gets no growth credit), so when growth explains nothing
//     the reading is the plain own-history z of the multiple. On prod data (2026-11-20) a REIT's own
//     growth explains little of its own multiple (full-history R² 0.00–0.05 for O / PLD / EQIX / VICI,
//     0.20 ARE), so this usually sits close to the plain z; the %ile form below is more distinctive.
//   • "P/FFO %ile at similar growth (NTM)": where today's P/FFO NTM sits (0–100) among the name's
//     own past days (5 years) whose NTM growth was within ±1.5pp of today's (±3pp if fewer than 60
//     such days). "Cheapest it has been when it grew this fast."
// Both are point-in-time (only days up to each date), lower = cheaper, plain numbers (no % units).
//
// NTM (constant maturity) instead of FY1 / FY2: FY1→FY2 growth changes definition every year at
// the fiscal-year roll (Q4 report), which steps the series. NTM blends the two vintages by the
// share of FY1 still ahead: estimate = w·FY1 + (1−w)·FY2 and growth = w·g1 + (1−w)·g2 with
// g1 = FY1/FY0 − 1 (the stored "FY1 … Growth") and g2 = FY2/FY1 − 1, w falling 1 → 0 between rolls.
// Roll days are found in the series themselves (the day FY1 takes the old FY2 value); a name with
// no detectable roll gets no reading. Everything runs on global date indices (≈ 252 a year).

import { sameYearFrom } from "./fyRoll";

export type GrowthAdjKind = "peg" | "yieldPlusGrowth" | "fitZ" | "condPct";
export interface GrowthAdjDef { fam: "FFO" | "AFFO"; kind: GrowthAdjKind }

export const GROWTH_ADJ_METRICS: Record<string, GrowthAdjDef> = {
  "PEG (P/FFO, NTM)": { fam: "FFO", kind: "peg" },
  "PEG (P/AFFO, NTM)": { fam: "AFFO", kind: "peg" },
  "FFO yield + growth (NTM)": { fam: "FFO", kind: "yieldPlusGrowth" },
  "AFFO yield + growth (NTM)": { fam: "AFFO", kind: "yieldPlusGrowth" },
  "P/FFO vs own growth fit z (NTM)": { fam: "FFO", kind: "fitZ" },
  "P/AFFO vs own growth fit z (NTM)": { fam: "AFFO", kind: "fitZ" },
  "P/FFO %ile at similar growth (NTM)": { fam: "FFO", kind: "condPct" },
  "P/AFFO %ile at similar growth (NTM)": { fam: "AFFO", kind: "condPct" },
};
export const GROWTH_ADJ_NAMES = Object.keys(GROWTH_ADJ_METRICS);
export const isGrowthAdjMetric = (m: string): boolean => m in GROWTH_ADJ_METRICS;
/** Plain-number readings (PEG ratio, z, 0–100 percentile): the "growth"/"yield" name rules that
 *  treat a metric as a decimal percent must not apply. The yield + growth forms ARE decimal %. */
export const isGrowthAdjPlain = (m: string): boolean => {
  const d = GROWTH_ADJ_METRICS[m];
  return !!d && d.kind !== "yieldPlusGrowth";
};

/** Own-history window (5 years of trading days) and its minimum for the fit / percentile forms. */
export const FIT_WINDOW = 1260, FIT_MIN = 504;
export const COND_BAND = 0.015, COND_BAND_WIDE = 0.03, COND_MIN = 60;

/** Below this NTM growth the PEG form has no reading. */
export const PEG_MIN_GROWTH = 0.01;

export function growthAdjSources(def: GrowthAdjDef): string[] {
  return ["close", `${def.fam} FY1`, `${def.fam} FY2`, `FY1 ${def.fam} Growth`];
}

type Pairs = [number, number][];

/** Forward-fill sparse [index, value] pairs onto every index from the first point to `end`. */
function carry(p: Pairs | undefined, end: number): Float64Array {
  const out = new Float64Array(end + 1).fill(NaN);
  if (!p?.length) return out;
  let j = 0, cur = NaN;
  for (let i = p[0][0]; i <= end; i++) {
    while (j < p.length && p[j][0] <= i) cur = p[j++][1];
    out[i] = cur;
  }
  return out;
}

/** Fiscal-year roll indices: days where FY1 jumps to (≈) the previous day's FY2. At most one per
 *  ~150 trading days (the strongest wins), so a large revision elsewhere in the year isn't a roll. */
export function detectRollIndices(fy1: Float64Array, fy2: Float64Array): number[] {
  const cands: { i: number; s: number }[] = [];
  let prev = -1;
  for (let i = 0; i < fy1.length; i++) {
    const a1 = fy1[i], a2 = fy2[i];
    if (!(a1 > 0) || !(a2 > 0)) continue;
    if (prev >= 0) {
      const p1 = fy1[prev], p2 = fy2[prev];
      if (a1 !== p1) {
        const own = Math.abs(Math.log(a1 / p1));      // FY1's move that day
        const cross = Math.abs(Math.log(a1 / p2));    // new FY1 vs old FY2
        const s = own - cross;
        if (cross < 0.02 && own > 0.005 && s > 0.004) cands.push({ i, s });
      }
    }
    prev = i;
  }
  cands.sort((x, y) => y.s - x.s);
  const kept: number[] = [];
  for (const c of cands) if (kept.every((k) => Math.abs(k - c.i) >= 150)) kept.push(c.i);
  return kept.sort((x, y) => x - y);
}

/** One row per close index with an NTM reading: price, NTM estimate, NTM growth (decimal). */
export interface NtmRow { i: number; px: number; est: number; g: number }

/** The metric as [index, value] pairs on the close's indices (undefined when not computable). */
export function growthAdjPairs(def: GrowthAdjDef, get: (stored: string) => Pairs | undefined): Pairs | undefined {
  const rows = ntmRows(def.fam, get);
  if (!rows) return undefined;
  const out: Pairs = [];
  if (def.kind === "peg") { for (const r of rows) if (r.g >= PEG_MIN_GROWTH) out.push([r.i, r.px / r.est / (r.g * 100)]); }
  else if (def.kind === "yieldPlusGrowth") { for (const r of rows) out.push([r.i, r.est / r.px + r.g]); }
  else if (def.kind === "fitZ") out.push(...growthFitZ(rows));
  else out.push(...growthCondPct(rows));
  return out.length ? out : undefined;
}

/** Rolling own-history fit ln(P/E_ntm) = a + b·g over the last FIT_WINDOW rows (running sums). */
export function growthFitZ(rows: NtmRow[]): Pairs {
  const out: Pairs = [];
  let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  const ys = rows.map((r) => Math.log(r.px / r.est));
  for (let k = 0; k < rows.length; k++) {
    const x = rows[k].g, y = ys[k];
    n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
    if (k >= FIT_WINDOW) { const xo = rows[k - FIT_WINDOW].g, yo = ys[k - FIT_WINDOW]; n--; sx -= xo; sy -= yo; sxx -= xo * xo; syy -= yo * yo; sxy -= xo * yo; }
    if (n < FIT_MIN) continue;
    const cxx = sxx - (sx * sx) / n, cyy = syy - (sy * sy) / n, cxy = sxy - (sx * sy) / n;
    if (!(cxx > 0) || !(cyy > 0)) continue;
    const b = Math.max(0, cxy / cxx); // no credit for growth when the multiple fell with it
    const a = sy / n - b * (sx / n);
    const ssr = Math.max(0, cyy - b * cxy);
    const s = Math.sqrt(ssr / (n - 2));
    if (!(s > 0)) continue;
    out.push([rows[k].i, (y - (a + b * x)) / s]);
  }
  return out;
}

/** Percentile (strictly below ÷ (n − 1) × 100) of today's ln P/E_ntm among the last FIT_WINDOW rows
 *  whose growth is within COND_BAND of today's (COND_BAND_WIDE when fewer than COND_MIN match). */
export function growthCondPct(rows: NtmRow[]): Pairs {
  const out: Pairs = [];
  const ys = rows.map((r) => Math.log(r.px / r.est));
  for (let k = FIT_MIN - 1; k < rows.length; k++) {
    const g0 = rows[k].g, y0 = ys[k];
    const from = Math.max(0, k - FIT_WINDOW + 1);
    for (const band of [COND_BAND, COND_BAND_WIDE]) {
      let nIn = 0, below = 0;
      for (let j = from; j <= k; j++) {
        if (Math.abs(rows[j].g - g0) > band) continue;
        nIn++;
        if (ys[j] < y0) below++;
      }
      if (nIn >= COND_MIN) { out.push([rows[k].i, (below / (nIn - 1)) * 100]); break; }
    }
  }
  return out;
}

/** NTM rows for a family (undefined without a detectable fiscal-year roll). */
export function ntmRows(fam: "FFO" | "AFFO", get: (stored: string) => Pairs | undefined): NtmRow[] | undefined {
  const def = { fam };
  const close = get("close");
  const f1p = get(`${def.fam} FY1`), f2p = get(`${def.fam} FY2`);
  if (!close?.length || !f1p?.length || !f2p?.length) return undefined;
  const end = close[close.length - 1][0];
  const fy1 = carry(f1p, end), fy2 = carry(f2p, end), g1 = carry(get(`FY1 ${def.fam} Growth`), end);
  const rolls = detectRollIndices(fy1, fy2);
  if (!rolls.length) return undefined;
  // Typical spacing (≈ 252); before the first / after the last known roll, rolls repeat at it.
  let span = 252;
  if (rolls.length >= 2) { const gaps = rolls.slice(1).map((r, k) => r - rolls[k]).sort((a, b) => a - b); span = gaps[gaps.length >> 1]; }
  const out: NtmRow[] = [];
  // After a roll between uploads FY1 and FY2 are the same year: the growth to it stays the one known before.
  const same = sameYearFrom(fy1, fy2);
  const heldG = same > 0 ? fy2[same - 1] / fy1[same - 1] - 1 : NaN;
  let k = 0; // first roll index > i
  for (const [i, px] of close) {
    while (k < rolls.length && rolls[k] <= i) k++;
    let prevR: number, nextR: number;
    if (k === 0) { nextR = rolls[0]; prevR = nextR - span; while (prevR > i) { nextR = prevR; prevR -= span; } }
    else if (k === rolls.length) { prevR = rolls[k - 1]; nextR = prevR + span; while (nextR <= i) { prevR = nextR; nextR += span; } }
    else { prevR = rolls[k - 1]; nextR = rolls[k]; }
    const w = Math.min(1, Math.max(0, (nextR - i) / (nextR - prevR)));
    const a = fy1[i], b = fy2[i];
    if (!(px > 0) || !(a > 0) || !(b > 0)) continue;
    const est = w * a + (1 - w) * b;
    const gb = same > 0 && i >= same ? heldG : b / a - 1;
    // FY0-based growth when it is credible; otherwise both vintages use FY2/FY1. Some names report FY0
    // on a different basis from the consensus estimates (EQIX: NAREIT FFO vs AFFO-style consensus, a
    // stored "FY1 FFO Growth" of 62%), which would swamp the blend.
    const ga = Number.isFinite(g1[i]) && Math.abs(g1[i]) <= 0.5 && Math.abs(g1[i] - gb) <= 0.2 ? g1[i] : gb;
    const g = w * ga + (1 - w) * gb;
    out.push({ i, px, est, g });
  }
  return out.length ? out : undefined;
}
