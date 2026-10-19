// Price-return attribution: decompose a total price move into the change in a
// valuation multiple vs the change in the underlying estimate, using the identity
//   Δln(P) = Δln(M) + Δln(E)   where P = M × E (price = multiple × estimate).
//
// Shared by the /attribution page (single-ticker charts + universe table) and the
// /ranking page (optional per-ticker attribution columns). The pure math and the
// basis-series loader live here so both consume one implementation.

import { fetchMetricSeries, prefetchDenseSeries, type MetricSeriesPoint } from "./fetchMetricSeries";
import { computeBasketWeights } from "./basketWeights";
import { resolveFundActualsKey, forwardFillOnDates } from "./fundMetrics";
import { getTickerEvents } from "./dataService";

export type BasisFamily = "FFO" | "AFFO" | "EPS" | "EPRA" | "Default";
// "ACT" = uploaded historical actuals (TTM, report-date stamped) instead of a
// consensus estimate vintage — decomposes price into re-rate vs REALIZED
// growth. The estimate series is resolved per ticker from the "Fund: " metrics
// (lib/fundMetrics), so the period is only available where actuals exist.
export type BasisPeriod = "FY0" | "FY1" | "FY2" | "LTM" | "ACT";
export type BasisMode = "auto" | BasisFamily;

export const BASIS_FAMILIES: BasisFamily[] = ["FFO", "AFFO", "EPS", "EPRA", "Default"];
export const BASIS_PERIODS: BasisPeriod[] = ["FY0", "FY1", "FY2", "LTM", "ACT"];

export interface BasisDef {
  // Stored multiple series to try, in order. FY1 multiples are stored under
  // parenthesized names ("P/FFO (FY1)"); FY2/LTM are plain ("P/FFO FY2").
  multiples: string[];
  estimate: string;
  label: string;
}

export interface AlignedData {
  dates: string[];
  close: number[];
  multiple: number[];
  estimate: number[];
  /** Fiscal-year roll dates neutralized by the roll adjustment (if applied). */
  rollDates?: string[];
}

export interface AttributionRow {
  ticker: string;
  basis: string;
  totalPct: number;
  multiplePct: number;
  estimatePct: number;
  multipleShare: number;
  estimateShare: number;
  sameDirection: boolean;
}

// The workbook carries FY0/FY1/FY2/LTM estimate vintages (no FY3 exists in the
// source data). FFO/AFFO bases for REITs; EPS basis as the generic fallback;
// EPRA (consensus earnings per share) for European names; "Default" resolves
// each ticker's per-company default via the Universe-tab rules ("EPS (Default)"
// pseudo-metrics — fetchMetricSeries resolves them per ticker). An empty
// estimate name means that family×period combination has no source data and
// loadBasisAligned skips it. Missing stored multiples are derived close ÷
// estimate, which keeps the identity exact.
const MULTIPLE_NAMES: Record<BasisFamily, Record<BasisPeriod, string[]>> = {
  FFO:  { FY0: ["P/FFO (FY0)"],  FY1: ["P/FFO (FY1)"], FY2: ["P/FFO FY2"],  LTM: ["P/FFO LTM"],  ACT: [] },
  AFFO: { FY0: ["P/AFFO (FY0)"], FY1: ["P/AFFO (FY1)"], FY2: ["P/AFFO FY2"], LTM: ["P/AFFO LTM"], ACT: [] },
  // EPS: deliberately NO stored multiple. The stored P/E series are Bloomberg's
  // pe_ratio() (Bloomberg-ADJUSTED EPS), which is not price ÷ the "EPS …"
  // (is_eps) series used as the estimate leg — the split left an unexplained
  // residual (O 1Y: −16% on LTM). Deriving close ÷ EPS keeps it exact; the P/E
  // series stay Bloomberg's everywhere else (user decision, 2026-10-07).
  EPS:  { FY0: [], FY1: [], FY2: [], LTM: [], ACT: [] },
  EPRA: { FY0: [], FY1: [], FY2: [], LTM: [], ACT: [] },
  Default: { FY0: [], FY1: [], FY2: [], LTM: [], ACT: [] },
};

/** Stored workbook series behind a basis (for the Charts research view):
 *  the multiple (when one is stored) and the estimate leg. */
export function attributionChartMetrics(family: BasisFamily, period: BasisPeriod): { multiple?: string; estimate?: string } {
  const multiple = MULTIPLE_NAMES[family]?.[period]?.[0];
  const estimate = ESTIMATE_NAMES[family]?.[period];
  return { ...(multiple ? { multiple } : {}), ...(estimate ? { estimate } : {}) };
}

const ESTIMATE_NAMES: Record<BasisFamily, Record<BasisPeriod, string>> = {
  FFO:  { FY0: "FFO FY0",  FY1: "FFO FY1",  FY2: "FFO FY2",  LTM: "FFO LTM",  ACT: "" },
  AFFO: { FY0: "AFFO FY0", FY1: "AFFO FY1", FY2: "AFFO FY2", LTM: "AFFO LTM", ACT: "" },
  EPS:  { FY0: "EPS FY0",  FY1: "EPS FY1",  FY2: "EPS FY2",  LTM: "EPS LTM",  ACT: "" },
  EPRA: {
    FY0: "EPRA Earnings per share (FY0)",
    FY1: "EPRA Earnings per share (consensus FY1)",
    FY2: "EPRA Earnings per share (consensus FY2)",
    LTM: "", // no LTM EPRA series in the workbook
    ACT: "",
  },
  Default: {
    FY0: "", // no FY0/LTM slots in the default-metric config
    FY1: "EPS FY1 (Default)",
    FY2: "EPS (Default)",
    LTM: "",
    ACT: "",
  },
};

const FAMILY_PREFIX: Record<BasisFamily, string> = {
  FFO: "P/FFO", AFFO: "P/AFFO", EPS: "P/E", EPRA: "P/EPRA", Default: "P/Default",
};

export function getBasisDef(family: BasisFamily, period: BasisPeriod): BasisDef {
  // ACT resolves per ticker (user-named uploaded metrics) — the loaders below
  // special-case it before consulting the static tables.
  if (period === "ACT") {
    return { multiples: [], estimate: "", label: `${FAMILY_PREFIX[family]} × TTM actuals (uploaded)` };
  }
  const estimate = ESTIMATE_NAMES[family][period];
  return {
    multiples: MULTIPLE_NAMES[family][period],
    estimate,
    label: estimate ? `${FAMILY_PREFIX[family]} × ${estimate}` : `${FAMILY_PREFIX[family]} ${period} (unavailable)`,
  };
}

export const WINDOW_OPTIONS = [
  { label: "1M", days: 21 }, { label: "3M", days: 63 }, { label: "6M", days: 126 },
  { label: "YTD", days: 0 }, { label: "1Y", days: 252 }, { label: "2Y", days: 504 },
  { label: "3Y", days: 756 }, { label: "5Y", days: 1260 },
];

// Inner-join close/multiple/estimate on their common dates, dropping non-finite
// or non-positive points (logs require > 0).
export function alignData(
  close: Array<{ time: string; value: number }>,
  multiple: Array<{ time: string; value: number }>,
  estimate: Array<{ time: string; value: number }>
): AlignedData {
  const multMap = new Map<string, number>();
  for (const p of multiple) if (Number.isFinite(p.value) && p.value > 0) multMap.set(p.time, p.value);
  const estMap = new Map<string, number>();
  for (const p of estimate) if (Number.isFinite(p.value) && p.value > 0) estMap.set(p.time, p.value);
  const dates: string[] = [], closes: number[] = [], mults: number[] = [], ests: number[] = [];
  for (const p of close) {
    if (!Number.isFinite(p.value) || p.value <= 0) continue;
    const m = multMap.get(p.time), e = estMap.get(p.time);
    if (m === undefined || e === undefined) continue;
    dates.push(p.time); closes.push(p.value); mults.push(m); ests.push(e);
  }
  return { dates, close: closes, multiple: mults, estimate: ests };
}

// ACT basis: forward-fill the sparse report-date-stamped actuals onto the
// close series' dates (the value the market knew each day), then derive the
// multiple as close ÷ actuals. Without the fill, alignData's inner join would
// collapse the axis to ~4 points per year. Returns null when the ticker has
// no uploaded actuals matching the family.
async function loadActualsAligned(
  ticker: string,
  family: BasisFamily,
  closeSeries: MetricSeriesPoint[],
  opts?: { end?: string },
): Promise<AlignedData | null> {
  const key = await resolveFundActualsKey(ticker, family);
  if (!key) return null;
  const sparse = await fetchMetricSeries(ticker, key, opts);
  if (!sparse.length) return null;
  const filled = forwardFillOnDates(sparse, closeSeries.map((p) => p.time));
  const estSeries: MetricSeriesPoint[] = [];
  const multSeries: MetricSeriesPoint[] = [];
  closeSeries.forEach((p, i) => {
    const e = filled[i];
    if (e != null && e > 0 && Number.isFinite(p.value) && p.value > 0) {
      estSeries.push({ time: p.time, value: e });
      multSeries.push({ time: p.time, value: p.value / e });
    }
  });
  if (!estSeries.length) return null;
  const aligned = alignData(closeSeries, multSeries, estSeries);
  return aligned.dates.length >= 2 ? aligned : null;
}

// ── Fiscal-year roll adjustment ──────────────────────────────────────────────
// FY1 / FY2 consensus series step forward a year at the Q4 report (mostly in
// February): FY1 takes over the old FY2 year and FY2 the year after. The step
// is the FY1→FY2 growth spread, not a revision, but a raw decomposition books
// it as an estimate "raise" (and the stored multiple drops by the same amount).
//
// Roll day t: the new FY1 is the old FY2 re-labelled (same fiscal year), so
// it matches the old FY2 better than an ordinary revision (FY1 and FY2 moving
// together) explains the day; rolls are also kept to the name's yearly roll
// season (see detectFyRolls). The genuine revision
// that day is ln(FY1[t] / FY2[t-1]) — that year re-estimated; the rest is the
// roll. Bloomberg uploads record the exact roll days ("fy_roll" events, from
// the FY1 period-end date); older data falls back to detection.
// Roll artifact:
//   FY1 basis artifact = FY2[t-1] / FY1[t-1]   (old spread)
//   FY2 basis artifact = FY2[t] / FY1[t]       (new spread)
// The adjustment chain-links the estimate across each roll (history rescaled,
// latest values untouched) and divides the multiple by the same factor, so
// P = M × E still holds on every date and the artifact moves out of Est.

const ROLL_KEY = "reit-viz:attr-roll-adjust";
export const ROLL_ADJUST_EVENT = "reit-viz-attr-roll-adjust";

/** App-wide default for the roll adjustment (on unless switched off). */
export function getRollAdjust(): boolean {
  try { return localStorage.getItem(ROLL_KEY) !== "0"; } catch { return true; }
}
export function setRollAdjust(on: boolean): void {
  try { localStorage.setItem(ROLL_KEY, on ? "1" : "0"); } catch { /* blocked */ }
  try { window.dispatchEvent(new CustomEvent(ROLL_ADJUST_EVENT, { detail: on })); } catch { /* no window */ }
}

export interface RollInfo {
  /** Roll dates (the first date carrying the new vintages). */
  dates: string[];
  /** Cumulative estimate factor per FY-series date: E_adj = E × factor. */
  factor: Map<string, number>;
}

/** Detect roll days from a family's FY1 + FY2 series and build the
 *  chain-link factors for `period` (FY1 or FY2). Pure — exported for tests. */
type FyRow = { time: string; f1: number; f2: number };

function fyRows(fy1: MetricSeriesPoint[], fy2: MetricSeriesPoint[]): FyRow[] {
  const m2 = new Map<string, number>();
  for (const p of fy2) if (Number.isFinite(p.value) && p.value > 0) m2.set(p.time, p.value);
  const rows: FyRow[] = [];
  for (const p of fy1) {
    const f2 = m2.get(p.time);
    if (f2 !== undefined && Number.isFinite(p.value) && p.value > 0) rows.push({ time: p.time, f1: p.value, f2 });
  }
  return rows;
}

/** Roll artifact on row i (see the section comment). */
function rollFactor(rows: FyRow[], i: number, period: "FY1" | "FY2"): number {
  return period === "FY1" ? rows[i - 1].f2 / rows[i - 1].f1 : rows[i].f2 / rows[i].f1;
}

function buildRollInfo(rows: FyRow[], rollAt: Map<number, number>): RollInfo {
  const factor = new Map<string, number>();
  let cum = 1;
  for (let i = rows.length - 1; i >= 0; i--) {
    factor.set(rows[i].time, cum);
    const k = rollAt.get(i);
    if (k !== undefined) cum *= k; // dates before the roll get the new vintage's scale
  }
  return { dates: [...rollAt.keys()].sort((a, b) => a - b).map((i) => rows[i].time), factor };
}

/** Roll factors at KNOWN roll dates (Bloomberg workbooks record the day FY1's
 *  fiscal-year end changes as the "fy_roll" event). Each date maps to the
 *  first FY row on or after it. */
export function fyRollsFromDates(
  fy1: MetricSeriesPoint[],
  fy2: MetricSeriesPoint[],
  period: "FY1" | "FY2",
  rollDates: string[],
): RollInfo {
  const rows = fyRows(fy1, fy2);
  const rollAt = new Map<number, number>();
  let i = 1;
  for (const d of [...rollDates].sort()) {
    while (i < rows.length && rows[i].time < d) i++;
    if (i >= rows.length) break;
    const k = rollFactor(rows, i, period);
    if (Number.isFinite(k) && Math.abs(Math.log(k)) <= 0.5) rollAt.set(i, k);
  }
  return buildRollInfo(rows, rollAt);
}

export function detectFyRolls(
  fy1: MetricSeriesPoint[],
  fy2: MetricSeriesPoint[],
  period: "FY1" | "FY2",
): RollInfo {
  const rows = fyRows(fy1, fy2);
  // Roll residual = |ln(FY1[t] / FY2[t-1])| (the new FY1 is the old FY2 re-labelled).
  // A candidate is a day that residual is small next to FY1's own move or next
  // to the parallel-revision residual |j2 − j1| (strength = the margin).
  type Cand = { i: number; strength: number; k: number; doy: number; year: string };
  const doyOf = (t: string) => {
    const d = new Date(`${t.slice(0, 10)}T00:00:00Z`);
    return Math.floor((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5);
  };
  const cands: Cand[] = [];
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i];
    const j1 = Math.log(b.f1 / a.f1);
    const j2 = Math.log(b.f2 / a.f2);
    const cross = Math.log(b.f1 / a.f2);
    const oldSpread = Math.log(a.f2 / a.f1), newSpread = Math.log(b.f2 / b.f1);
    if (Math.max(Math.abs(j1), Math.abs(j2)) < 0.005) continue;           // nothing moved
    if (Math.abs(oldSpread) > 0.5 || Math.abs(newSpread) > 0.5) continue; // garbage guard
    // Either signature: the new FY1 ≈ old FY2 relative to FY1's own move (wide
    // spreads, both vintages stepping by the spread), or the roll explaining the
    // day better than a parallel revision (narrow old spread, FY2 jumping alone).
    const strength = Math.max(Math.abs(j1) - Math.abs(cross) / 0.6, Math.abs(j2 - j1) - Math.abs(cross));
    if (strength <= 0.002) continue;
    cands.push({ i, strength, k: rollFactor(rows, i, period), doy: doyOf(b.time), year: b.time.slice(0, 4) });
  }
  // Rolls recur once a year at about the same calendar date (the Q4 report).
  // Learn the name's roll season from its clearest yearly candidates and keep
  // only candidates near it — a one-off big FY2-only revision elsewhere in the
  // year is left alone.
  const bestByYear = new Map<string, Cand>();
  for (const c of cands) {
    const b = bestByYear.get(c.year);
    if (!b || c.strength > b.strength) bestByYear.set(c.year, c);
  }
  const strong = [...bestByYear.values()].filter((c) => c.strength >= 0.01);
  let season: number | null = null;
  if (strong.length >= 2) {
    // Circular median on the day-of-year: the candidate whose summed distance
    // to the others is smallest.
    const circ = (x: number, y: number) => { const d = Math.abs(x - y) % 365; return Math.min(d, 365 - d); };
    let best = Infinity;
    for (const c of strong) {
      const tot = strong.reduce((acc, o) => acc + circ(c.doy, o.doy), 0);
      if (tot < best) { best = tot; season = c.doy; }
    }
  }
  const inSeason = (c: Cand) => {
    if (season == null) return c.strength >= 0.01;
    const d = Math.abs(c.doy - season) % 365;
    return Math.min(d, 365 - d) <= 40;
  };
  // At most one roll per ~9 months: keep the clearest in-season candidate.
  const picked: Cand[] = [];
  for (const c of cands) {
    if (!inSeason(c)) continue;
    const last = picked[picked.length - 1];
    if (last && c.i - last.i < 190) {
      if (c.strength > last.strength) picked[picked.length - 1] = c;
      continue;
    }
    picked.push(c);
  }
  return buildRollInfo(rows, new Map(picked.map((c) => [c.i, c.k])));
}

/** Roll info for a ticker's family/period, or null when not applicable. */
async function fyRollInfo(ticker: string, family: BasisFamily, period: BasisPeriod, opts?: { end?: string }): Promise<RollInfo | null> {
  if (period !== "FY1" && period !== "FY2") return null;
  const n1 = ESTIMATE_NAMES[family].FY1, n2 = ESTIMATE_NAMES[family].FY2;
  if (!n1 || !n2) return null;
  const [s1, s2] = await Promise.all([fetchMetricSeries(ticker, n1, opts), fetchMetricSeries(ticker, n2, opts)]);
  if (s1.length < 2 || s2.length < 2) return null;
  // Exact roll days when the workbook recorded them; detection otherwise
  // (FactSet-era data, names not yet re-uploaded).
  const ev = await getTickerEvents(ticker).catch(() => ({} as Record<string, any>));
  const known: string[] = Array.isArray(ev?.fy_roll) ? ev.fy_roll.filter((d: any) => typeof d === "string") : [];
  const info = known.length ? fyRollsFromDates(s1, s2, period, known) : detectFyRolls(s1, s2, period);
  return info.dates.length ? info : null;
}

/** Factor lookup forward-filled onto ascending dates. */
function rollFactorsOn(dates: string[], info: RollInfo): number[] {
  const keys = [...info.factor.keys()].sort();
  const out: number[] = [];
  let k = 0, cur = keys.length ? info.factor.get(keys[0])! : 1;
  for (const d of dates) {
    while (k < keys.length && keys[k] <= d) { cur = info.factor.get(keys[k])!; k++; }
    out.push(cur);
  }
  return out;
}

/** Apply roll factors to aligned data. */
export function applyRollAdjust(a: AlignedData, info: RollInfo): AlignedData {
  const f = rollFactorsOn(a.dates, info);
  return {
    ...a,
    estimate: a.estimate.map((v, i) => v * f[i]),
    multiple: a.multiple.map((v, i) => v / f[i]),
    rollDates: info.dates,
  };
}

/** A ticker's estimate series with the roll removed (basket members). */
async function rollAdjustedEstimate(ticker: string, family: BasisFamily, period: BasisPeriod, series: MetricSeriesPoint[]): Promise<MetricSeriesPoint[]> {
  const info = await fyRollInfo(ticker, family, period).catch(() => null);
  if (!info) return series;
  const f = rollFactorsOn(series.map((p) => p.time), info);
  return series.map((p, i) => ({ time: p.time, value: p.value * f[i] }));
}

// Fetch + align close/multiple/estimate for one ticker under a basis family and
// estimate period. "auto" tries FFO first (REITs), then EPS (generic fallback).
// If no stored multiple series exists for the combination, the multiple is
// derived pointwise as close ÷ estimate, which makes the identity exact.
export async function loadBasisAligned(
  ticker: string,
  mode: BasisMode,
  period: BasisPeriod,
  opts?: { end?: string; rollAdjust?: boolean },
): Promise<{ basis: BasisFamily; aligned: AlignedData } | null> {
  const rollAdjust = opts?.rollAdjust ?? getRollAdjust();
  // "auto": REIT FFO first, then EPRA (European names), then generic EPS.
  const families: BasisFamily[] = mode === "auto" ? ["FFO", "EPRA", "EPS"] : [mode];
  // One slim record for every series the loop below may read (close, each
  // family's estimate + multiples + FY1/FY2 roll legs), not one per call.
  if (period !== "ACT") {
    const names = ["close"];
    for (const f of families) {
      const d = getBasisDef(f, period);
      if (d.estimate) names.push(d.estimate, ...d.multiples);
      if (rollAdjust && ESTIMATE_NAMES[f].FY1 && ESTIMATE_NAMES[f].FY2) names.push(ESTIMATE_NAMES[f].FY1!, ESTIMATE_NAMES[f].FY2!);
    }
    await prefetchDenseSeries(ticker, names);
  }
  const closeSeries = await fetchMetricSeries(ticker, "close", opts);
  if (!closeSeries.length) return null;
  for (const family of families) {
    if (period === "ACT") {
      const aligned = await loadActualsAligned(ticker, family, closeSeries, opts);
      if (aligned) return { basis: family, aligned };
      continue;
    }
    const def = getBasisDef(family, period);
    if (!def.estimate) continue; // combination has no source data
    const estSeries = await fetchMetricSeries(ticker, def.estimate, opts);
    if (!estSeries.length) continue;
    let multSeries: MetricSeriesPoint[] = [];
    for (const name of def.multiples) {
      multSeries = await fetchMetricSeries(ticker, name, opts);
      if (multSeries.length) break;
    }
    if (!multSeries.length) {
      const estMap = new Map(estSeries.map((p) => [p.time, p.value]));
      multSeries = [];
      for (const p of closeSeries) {
        const e = estMap.get(p.time);
        if (e !== undefined && e > 0 && Number.isFinite(p.value) && p.value > 0) {
          multSeries.push({ time: p.time, value: p.value / e });
        }
      }
    }
    if (!multSeries.length) continue;
    let aligned = alignData(closeSeries, multSeries, estSeries);
    if (aligned.dates.length < 2) continue;
    if (rollAdjust) {
      const info = await fyRollInfo(ticker, family, period, opts).catch(() => null);
      if (info) aligned = applyRollAdjust(aligned, info);
    }
    return { basis: family, aligned };
  }
  return null;
}

// ── Pair (A/B ratio) support ─────────────────────────────────────────────────
// For a ratio the identity survives componentwise: P_A/P_B = (M_A/M_B) ×
// (E_A/E_B), so the same log decomposition applies to the combined series.
// Legs may be plain tickers or baskets ("BASKET:<id>", ids kept verbatim —
// they can contain spaces/colons but never "/").

export function parseAttributionPair(symbol: string): { a: string; b: string } | null {
  const m = symbol.trim().match(/^(BASKET:[^/]+?|[A-Za-z0-9.\-]{1,12})\s*\/\s*(BASKET:[^/]+|[A-Za-z0-9.\-]{1,12})$/);
  if (!m) return null;
  const norm = (s: string) => (s.startsWith("BASKET:") ? s.trim() : s.toUpperCase());
  return { a: norm(m[1]), b: norm(m[2]) };
}

// ── Basket legs ──────────────────────────────────────────────────────────────
// A basket leg aggregates close AND estimate as per-date weighted averages of
// its constituents (same computeBasketWeights scheme as the price index;
// weights renormalize over the members present at each date; a date needs at
// least half the members-with-data). The basket multiple is DERIVED as
// close ÷ estimate, which keeps P = M × E exact for the aggregate — a
// weighted average of member multiples would not.

export interface AttributionBasketLike {
  id: string;
  name: string;
  tickers: string[];
  [key: string]: unknown;
}

async function weightedBasketSeries(
  basket: AttributionBasketLike,
  metric: string,
  weights: Record<string, number>,
  transform?: (ticker: string, series: MetricSeriesPoint[]) => Promise<MetricSeriesPoint[]>,
): Promise<MetricSeriesPoint[]> {
  const legs = await Promise.all(
    basket.tickers.map(async (t) => {
      const s = await fetchMetricSeries(t, metric).catch(() => [] as MetricSeriesPoint[]);
      return transform && s.length ? transform(t, s).catch(() => s) : s;
    }),
  );
  const withData = legs.filter((l) => l.length > 0).length;
  if (withData === 0) return [];
  const wOf = (t: string) => {
    const w = weights[t];
    return Number.isFinite(w) && w > 0 ? w : 1 / basket.tickers.length;
  };
  const minCount = Math.max(1, Math.ceil(withData / 2));
  const byDate = new Map<string, { v: number; w: number; n: number }>();
  basket.tickers.forEach((t, i) => {
    const w = wOf(t);
    for (const p of legs[i]) {
      if (!Number.isFinite(p.value)) continue;
      const e = byDate.get(p.time) ?? { v: 0, w: 0, n: 0 };
      e.v += w * p.value;
      e.w += w;
      e.n += 1;
      byDate.set(p.time, e);
    }
  });
  return [...byDate.entries()]
    .filter(([, e]) => e.n >= minCount && e.w > 0)
    .map(([time, e]) => ({ time, value: e.v / e.w }))
    .sort((a, b) => a.time.localeCompare(b.time));
}

export async function loadBasketBasisAligned(
  basket: AttributionBasketLike,
  mode: BasisMode,
  period: BasisPeriod,
  opts?: { rollAdjust?: boolean },
): Promise<{ basis: BasisFamily; aligned: AlignedData } | null> {
  if (!basket.tickers?.length) return null;
  const rollAdjust = opts?.rollAdjust ?? getRollAdjust();
  let weights: Record<string, number> = {};
  try {
    const needCloses = basket.weighting === "price" || basket.weighting === "inverse_vol";
    const closesByTicker: Record<string, MetricSeriesPoint[]> = {};
    if (needCloses) {
      const closes = await Promise.all(
        basket.tickers.map((t) => fetchMetricSeries(t, "close").catch(() => [] as MetricSeriesPoint[])),
      );
      basket.tickers.forEach((t, i) => { closesByTicker[t] = closes[i]; });
    }
    weights = (await computeBasketWeights({ ...basket }, closesByTicker, fetchMetricSeries)).weights;
  } catch { /* equal-weight fallback inside weightedBasketSeries */ }
  const closeSeries = await weightedBasketSeries(basket, "close", weights);
  if (!closeSeries.length) return null;
  const families: BasisFamily[] = mode === "auto" ? ["FFO", "EPRA", "EPS"] : [mode];
  for (const family of families) {
    if (period === "ACT") {
      // Each member's actuals key is its own — resolve per member, forward-fill
      // each onto the basket close dates, then weighted-average per date (same
      // ≥-half-the-members rule as weightedBasketSeries).
      const closeDates = closeSeries.map((p) => p.time);
      const memberFills = await Promise.all(
        basket.tickers.map(async (t) => {
          try {
            const key = await resolveFundActualsKey(t, family);
            if (!key) return null;
            const sparse = await fetchMetricSeries(t, key);
            return sparse.length ? forwardFillOnDates(sparse, closeDates) : null;
          } catch { return null; }
        }),
      );
      const withData = memberFills.filter(Boolean).length;
      if (withData === 0) continue;
      const minCount = Math.max(1, Math.ceil(withData / 2));
      const wOf = (t: string) => {
        const w = weights[t];
        return Number.isFinite(w) && w > 0 ? w : 1 / basket.tickers.length;
      };
      const estSeries: MetricSeriesPoint[] = [];
      const multSeries: MetricSeriesPoint[] = [];
      closeSeries.forEach((p, i) => {
        let v = 0, w = 0, n = 0;
        basket.tickers.forEach((t, k) => {
          const e = memberFills[k]?.[i];
          if (e != null && Number.isFinite(e)) { const tw = wOf(t); v += tw * e; w += tw; n += 1; }
        });
        if (n >= minCount && w > 0) {
          const est = v / w;
          if (est > 0 && Number.isFinite(p.value) && p.value > 0) {
            estSeries.push({ time: p.time, value: est });
            multSeries.push({ time: p.time, value: p.value / est });
          }
        }
      });
      if (!estSeries.length) continue;
      const aligned = alignData(closeSeries, multSeries, estSeries);
      if (aligned.dates.length >= 2) return { basis: family, aligned };
      continue;
    }
    const def = getBasisDef(family, period);
    if (!def.estimate) continue;
    // Members roll on different days: adjust each before averaging.
    const estSeries = await weightedBasketSeries(basket, def.estimate, weights,
      rollAdjust ? (t, ser) => rollAdjustedEstimate(t, family, period, ser) : undefined);
    if (!estSeries.length) continue;
    const estMap = new Map(estSeries.map((p) => [p.time, p.value]));
    const multSeries: MetricSeriesPoint[] = [];
    for (const p of closeSeries) {
      const e = estMap.get(p.time);
      if (e !== undefined && e > 0 && Number.isFinite(p.value) && p.value > 0) {
        multSeries.push({ time: p.time, value: p.value / e });
      }
    }
    if (!multSeries.length) continue;
    const aligned = alignData(closeSeries, multSeries, estSeries);
    if (aligned.dates.length >= 2) return { basis: family, aligned };
  }
  return null;
}

export function combineAlignedRatio(a: AlignedData, b: AlignedData): AlignedData {
  const idx = new Map<string, number>();
  b.dates.forEach((d, i) => idx.set(d, i));
  const dates: string[] = [], close: number[] = [], multiple: number[] = [], estimate: number[] = [];
  a.dates.forEach((d, i) => {
    const j = idx.get(d);
    if (j === undefined) return;
    dates.push(d);
    close.push(a.close[i] / b.close[j]);
    multiple.push(a.multiple[i] / b.multiple[j]);
    estimate.push(a.estimate[i] / b.estimate[j]);
  });
  return { dates, close, multiple, estimate };
}

// Like loadBasisAligned but also accepts "A/B" pair symbols (each leg loaded
// under the same basis mode/period, inner-joined, divided) and basket legs
// ("BASKET:<id>" — resolved via `resolveBasket`, aggregated by the basket's
// weighting scheme). Under "auto" the legs may resolve different families
// (e.g. FFO vs EPS) — the identity still holds per leg, so the ratio
// decomposition stays exact.
export async function loadBasisAlignedAny(
  symbol: string,
  mode: BasisMode,
  period: BasisPeriod,
  opts?: { end?: string; rollAdjust?: boolean },
  resolveBasket?: (id: string) => AttributionBasketLike | undefined,
): Promise<{ basis: BasisFamily; aligned: AlignedData } | null> {
  const loadLeg = (leg: string) => {
    if (leg.startsWith("BASKET:")) {
      const basket = resolveBasket?.(leg.slice("BASKET:".length));
      return basket ? loadBasketBasisAligned(basket, mode, period, opts) : Promise.resolve(null);
    }
    return loadBasisAligned(leg, mode, period, opts);
  };
  const pair = parseAttributionPair(symbol);
  if (!pair) return loadLeg(symbol.trim());
  const [ra, rb] = await Promise.all([loadLeg(pair.a), loadLeg(pair.b)]);
  if (!ra || !rb) return null;
  const aligned = combineAlignedRatio(ra.aligned, rb.aligned);
  if (aligned.dates.length < 2) return null;
  return { basis: ra.basis, aligned };
}

/** Resample aligned daily data to weekly (default) or calendar-month bars —
 *  last observation per bucket, carrying that bucket's final trading date.
 *  The P = M × E identity survives pointwise sampling untouched. */
export function resampleAlignedWeekly(a: AlignedData, mode: "weekly" | "monthly" = "weekly"): AlignedData {
  const keyOf = (t: string): string => {
    if (mode === "monthly") return t.slice(0, 7);
    const d = new Date(t.slice(0, 10) + "T00:00:00Z");
    if (Number.isNaN(d.getTime())) return t;
    const day = (d.getUTCDay() + 6) % 7; // Mon=0
    d.setUTCDate(d.getUTCDate() - day);
    return d.toISOString().slice(0, 10);
  };
  const dates: string[] = [], close: number[] = [], multiple: number[] = [], estimate: number[] = [];
  let curKey = "";
  for (let i = 0; i < a.dates.length; i++) {
    const k = keyOf(a.dates[i]);
    if (k !== curKey) {
      dates.push(a.dates[i]); close.push(a.close[i]); multiple.push(a.multiple[i]); estimate.push(a.estimate[i]);
      curKey = k;
    } else {
      const j = dates.length - 1;
      dates[j] = a.dates[i]; close[j] = a.close[i]; multiple[j] = a.multiple[i]; estimate[j] = a.estimate[i];
    }
  }
  return { dates, close, multiple, estimate };
}

export interface CumPoint { date: string; total: number; mult: number; est: number }

/** Cumulative log-% decomposition anchored at `startIdx` (the /attribution
 *  page keeps a local copy of this — shared here for the Compare views). */
export function buildCumulativePath(data: AlignedData, startIdx: number): CumPoint[] {
  const result: CumPoint[] = [];
  const c0 = data.close[startIdx], m0 = data.multiple[startIdx], e0 = data.estimate[startIdx];
  if (!Number.isFinite(c0) || !Number.isFinite(m0) || !Number.isFinite(e0)) return result;
  for (let i = startIdx; i < data.dates.length; i++) {
    result.push({
      date: data.dates[i],
      total: Math.log(data.close[i] / c0) * 100,
      mult: Math.log(data.multiple[i] / m0) * 100,
      est: Math.log(data.estimate[i] / e0) * 100,
    });
  }
  return result;
}

export interface RollingPoint { date: string; total: number; mult: number; est: number }

// Trailing-`rollingDays` decomposition at every aligned date from `startIdx`
// forward: each point is the log return over the prior `rollingDays` trading
// days split into multiple vs estimate contributions (all in log-%, so
// total = mult + est exactly).
export function buildRollingPath(data: AlignedData, startIdx: number, rollingDays: number): RollingPoint[] {
  const result: RollingPoint[] = [];
  for (let i = Math.max(startIdx, rollingDays); i < data.dates.length; i++) {
    const j = i - rollingDays;
    if (j < 0 || data.close[j] <= 0 || data.multiple[j] <= 0 || data.estimate[j] <= 0) continue;
    result.push({
      date: data.dates[i],
      total: Math.log(data.close[i] / data.close[j]) * 100,
      mult: Math.log(data.multiple[i] / data.multiple[j]) * 100,
      est: Math.log(data.estimate[i] / data.estimate[j]) * 100,
    });
  }
  return result;
}

// Resolve the window-start index. windowDays === 0 means YTD (first date of the
// final year); otherwise it's `windowDays` trading days before the last point.
export function getStartIndex(dates: string[], windowDays: number): number {
  if (!dates.length) return 0;
  if (windowDays === 0) {
    const year = dates[dates.length - 1].slice(0, 4);
    for (let i = dates.length - 1; i >= 0; i--) if (dates[i].slice(0, 4) !== year) return i;
    return 0;
  }
  return Math.max(0, dates.length - 1 - windowDays);
}

// Decompose the [start, end] move for one ticker. `end` is the last aligned point,
// so trim the aligned series to an as-of date beforehand if you need a fixed end.
export function computeAttributionRow(ticker: string, basis: string, data: AlignedData, windowDays: number): AttributionRow | null {
  if (data.dates.length < 2) return null;
  const startIdx = getStartIndex(data.dates, windowDays);
  const endIdx = data.dates.length - 1;
  if (startIdx >= endIdx) return null;
  const c0 = data.close[startIdx], c1 = data.close[endIdx];
  const m0 = data.multiple[startIdx], m1 = data.multiple[endIdx];
  const e0 = data.estimate[startIdx], e1 = data.estimate[endIdx];
  if ([c0, c1, m0, m1, e0, e1].some(v => !Number.isFinite(v))) return null;
  const multPct = Math.log(m1 / m0) * 100;
  const estPct = Math.log(e1 / e0) * 100;
  const sumAbs = Math.abs(multPct) + Math.abs(estPct);
  const multipleShare = sumAbs > 0 ? Math.abs(multPct) / sumAbs : 0;
  const estimateShare = sumAbs > 0 ? Math.abs(estPct) / sumAbs : 0;
  return {
    ticker, basis,
    totalPct: (c1 / c0 - 1) * 100,
    multiplePct: multPct,
    estimatePct: estPct,
    multipleShare,
    estimateShare,
    sameDirection: Math.sign(multPct) === Math.sign(estPct) && multPct !== 0,
  };
}
