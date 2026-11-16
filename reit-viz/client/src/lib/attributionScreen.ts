// Attribution screener + event study kernel (pages/AttributionScreener.tsx,
// run in workers/attributionScreen.worker.ts with an inline fallback).
//
// Every ticker's aligned close / multiple / estimate series (lib/attribution
// loadBasisAligned) is turned into per-date trailing-window fields:
//   tot / mult / est     log-% move over the window (tot = mult + est exactly)
//   multShare            |mult| / (|mult| + |est|) × 100
//   multPct / estPct     trailing-5Y percentile of this window's mult / est
//                        contribution vs the name's own history (no lookahead)
//   levelPct             trailing-5Y percentile of the multiple LEVEL
//   multVsPeers / estVsPeers  contribution minus the median of the OTHER
//                        names in the same group on the same date
// plus the six attribution states of lib/attributionBacktest.
//
// Screen = each name's fields on its last date, with forward-return history
// for its current state. Study = every date a user condition triggered across
// the whole scope, with forward returns measured four ways: absolute, vs an
// equal-weight index of the name's peers (same group, self excluded), vs an
// equal-weight index of the whole scope (self excluded), and vs the name's own
// average drift. All returns are log-% (×100), like the rest of the
// attribution suite.

import { ATTR_STATES, classifyAttrState, type AttrState } from "./attributionBacktest";

// ── Public types ─────────────────────────────────────────────────────────────

export type AttrField =
  | "tot" | "mult" | "est" | "multShare"
  | "multPct" | "estPct" | "levelPct"
  | "multVsPeers" | "estVsPeers";

// `label` = the short name in the condition builder / rule text; `header` = the
// Screen table header (docs/plain-english-headers-plan.md C3), which also feeds the
// column-filter label; `help` = the hover definition. Conditions persist by `key`.
export const ATTR_FIELDS: { key: AttrField; label: string; header: string; unit: "%" | "pctile" | "share"; help: string }[] = [
  { key: "tot", label: "Price move", header: "Price move (log %)", unit: "%", help: "Price change over the window, in log % (ln of last ÷ start close × 100). Equals Re-rating + Revisions exactly." },
  { key: "mult", label: "Re-rating", header: "Re-rating (log %)", unit: "%", help: "Change in the valuation multiple over the window, in log %. Positive = the multiple expanded." },
  { key: "est", label: "Revisions", header: "Revisions (log %)", unit: "%", help: "Change in the consensus estimate over the window, in log %. Positive = estimates raised." },
  { key: "multShare", label: "% from re-rating", header: "% from re-rating", unit: "share", help: "Share of the move that came from the multiple: |Re-rating| ÷ (|Re-rating| + |Revisions|), 0–100. 100 = all from the multiple." },
  { key: "multPct", label: "Re-rating vs own 5Y", header: "Re-rating vs own 5Y (0–100)", unit: "pctile", help: "This window's re-rating ranked against the name's own trailing 5 years (0 = its biggest de-rating, 100 = its biggest re-rating)." },
  { key: "estPct", label: "Revisions vs own 5Y", header: "Revisions vs own 5Y (0–100)", unit: "pctile", help: "This window's estimate revision ranked against the name's own trailing 5 years (0 = its biggest cut, 100 = its biggest raise)." },
  { key: "levelPct", label: "Multiple richness", header: "Multiple richness (0–100)", unit: "pctile", help: "Where the multiple itself sits in its own trailing 5 years (0 = cheapest, 100 = most expensive)." },
  { key: "multVsPeers", label: "Re-rating vs peers", header: "Re-rating vs peers (pp)", unit: "%", help: "Re-rating minus the median re-rating of the other names in its group on the same date, in log-% points." },
  { key: "estVsPeers", label: "Revisions vs peers", header: "Revisions vs peers (pp)", unit: "%", help: "Estimate revision minus the median revision of the other names in its group on the same date, in log-% points." },
];
const FIELD_KEYS = ATTR_FIELDS.map((f) => f.key);

export type AttrMeasure = "abs" | "peers" | "scope" | "drift";
export const ATTR_MEASURES: { key: AttrMeasure; label: string; help: string }[] = [
  { key: "peers", label: "vs Peers", help: "Forward return minus an equal-weight index of the other names in the same group" },
  { key: "scope", label: "vs Scope", help: "Forward return minus an equal-weight index of every other name in the scope" },
  { key: "drift", label: "vs own drift", help: "Forward return minus the name's own average return over the same number of days (full history)" },
  { key: "abs", label: "Absolute", help: "Raw forward price return" },
];
const MEASURES: AttrMeasure[] = ["abs", "peers", "scope", "drift"];

export interface AttrClause { field: AttrField; op: "gte" | "lte"; value: number }
export interface AttrCondition { clauses: AttrClause[]; states: AttrState[] }

export interface AttrSeriesInput {
  ticker: string;
  group: string;
  basis: string;
  dates: string[];
  close: number[];
  multiple: number[];
  estimate: number[];
}

export interface PrepParams {
  /** Trailing decomposition window, trading days. */
  window: number;
  /** State dominance threshold on |est| / (|est| + |mult|), 0.5–0.95. */
  shareThreshold: number;
  /** Trailing history for the %ile fields, trading days (default 1260 = 5Y). */
  histLen?: number;
  /** Minimum history observations before a %ile is reported (default 252). */
  minHist?: number;
}

export interface FwdStats {
  n: number;
  median: number;
  mean: number;
  hit: number;       // % of values > 0
  t: number | null;  // plain t-stat (overlapping samples — optimistic)
  /** t-stat over calendar-month cluster means (event stats: of the edge over
   *  the baseline mean; baseline stats: vs 0). */
  tClust: number | null;
  p25: number;
  p75: number;
}

export interface ScreenParams extends PrepParams {
  horizon: number;
  measure: AttrMeasure;
  /** History start (YYYY-MM-DD, "" = all) for the state forward-return columns. */
  startDate: string;
}

export interface ScreenRow {
  ticker: string;
  group: string;
  basis: string;
  date: string;
  values: Record<AttrField, number | null>;
  state: AttrState | null;
  /** Consecutive bars (ending today) in the current state. */
  stateDays: number;
  /** Forward return after past dates when THIS name was in today's state. */
  own: { n: number; median: number; hit: number } | null;
  /** Same, pooled over every name in the scope. */
  all: { n: number; median: number; hit: number } | null;
}

export interface ScreenResult {
  rows: ScreenRow[];
  maxDate: string;
}

export interface StudyParams extends PrepParams {
  cond: AttrCondition;
  horizons: number[];
  /** Bars after a trigger before the same name can trigger again. */
  cooldown: number;
  /** Trigger only on the bar the condition turns true. */
  edgeOnly: boolean;
  startDate: string;
  /** Events returned in the event list (most recent first). */
  maxEvents?: number;
}

export interface StudyEvent {
  ticker: string;
  group: string;
  date: string;
  tot: number | null;
  mult: number | null;
  est: number | null;
  state: AttrState | null;
  /** fwd[measure][horizonIndex] */
  fwd: Record<AttrMeasure, (number | null)[]>;
}

export interface BreakdownRow {
  key: string;
  n: number;
  lastDate: string;
  /** stats[measure][horizonIndex] — {n, mean, median, hit} */
  stats: Record<AttrMeasure, ({ n: number; mean: number; median: number; hit: number } | null)[]>;
}

export interface StudyResult {
  horizons: number[];
  nEvents: number;
  nTickers: number;
  firstDate: string;
  lastDate: string;
  /** stats[measure][horizonIndex] */
  stats: Record<AttrMeasure, (FwdStats | null)[]>;
  baseline: Record<AttrMeasure, (FwdStats | null)[]>;
  /** Day-by-day path after the trigger, per measure. */
  path: Record<AttrMeasure, { k: number; mean: number; median: number; p25: number; p75: number; base: number; n: number }[]>;
  /** Every event's forward value per measure × horizon (histograms). */
  dist: Record<AttrMeasure, number[][]>;
  byGroup: BreakdownRow[];
  byTicker: BreakdownRow[];
  byYear: BreakdownRow[];
  events: StudyEvent[];
  firingNow: { ticker: string; group: string; date: string; days: number; stale: boolean; tot: number | null; mult: number | null; est: number | null }[];
  maxDate: string;
}

// ── Presets (shared by the Screen quick-screens and the Study builder) ───────

export interface AttrPreset { key: string; label: string; blurb: string; cond: AttrCondition }

export const ATTR_PRESETS: AttrPreset[] = [
  { key: "compression", label: "Compression",
    blurb: "Estimates up, multiple down by more: the stock cheapened while fundamentals improved (long setup)",
    cond: { states: ["compression"], clauses: [{ field: "est", op: "gte", value: 1 }] } },
  { key: "hollow", label: "Hollow rally",
    blurb: "Up 5%+ with 80%+ of it from the multiple and estimates flat or down: price ran ahead of fundamentals (fade setup)",
    cond: { states: [], clauses: [{ field: "tot", op: "gte", value: 5 }, { field: "multShare", op: "gte", value: 80 }, { field: "est", op: "lte", value: 0.5 }] } },
  { key: "revmom", label: "Revision momentum",
    blurb: "Estimates up 2%+ and at least 2 points more than peers: analysts are chasing the name upward",
    cond: { states: [], clauses: [{ field: "est", op: "gte", value: 2 }, { field: "estVsPeers", op: "gte", value: 2 }] } },
  { key: "revsell", label: "Revision-led selloff",
    blurb: "Price down mostly because estimates were cut 2%+ (momentum short)",
    cond: { states: ["rev-selloff"], clauses: [{ field: "est", op: "lte", value: -2 }] } },
  { key: "xderate", label: "Extreme de-rating",
    blurb: "Worst 5% re-rating in its own 5-year history while estimates held up (mean-reversion long)",
    cond: { states: [], clauses: [{ field: "multPct", op: "lte", value: 5 }, { field: "est", op: "gte", value: -1 }] } },
  { key: "xrerate", label: "Extreme re-rating",
    blurb: "Top 5% re-rating in its own 5-year history without estimate support (mean-reversion short)",
    cond: { states: [], clauses: [{ field: "multPct", op: "gte", value: 95 }, { field: "est", op: "lte", value: 1 }] } },
  { key: "peerlag", label: "Lagging peers",
    blurb: "Estimates kept pace with peers but the multiple lagged them by 5+ points (pair / catch-up candidate)",
    cond: { states: [], clauses: [{ field: "estVsPeers", op: "gte", value: 0 }, { field: "multVsPeers", op: "lte", value: -5 }] } },
  { key: "cheapimp", label: "Cheap + improving",
    blurb: "Multiple in the cheapest 20% of its 5-year range while estimates are rising",
    cond: { states: [], clauses: [{ field: "levelPct", op: "lte", value: 20 }, { field: "est", op: "gte", value: 1 }] } },
];

export function describeCondition(c: AttrCondition): string {
  const parts = c.clauses.map((cl) => {
    const f = ATTR_FIELDS.find((x) => x.key === cl.field);
    const unit = f?.unit === "%" ? "%" : "";
    return `${f?.label ?? cl.field} ${cl.op === "gte" ? "≥" : "≤"} ${cl.value}${unit}`;
  });
  if (c.states.length) parts.unshift(`state ∈ {${c.states.join(", ")}}`);
  return parts.join(" AND ") || "(no condition)";
}

// ── Stats helpers ────────────────────────────────────────────────────────────

function quantileSorted(s: number[], q: number): number {
  if (!s.length) return NaN;
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

function tOf(vals: number[]): number | null {
  const n = vals.length;
  if (n < 3) return null;
  const mean = vals.reduce((a, b) => a + b, 0) / n;
  let ss = 0;
  for (const v of vals) ss += (v - mean) ** 2;
  const sd = Math.sqrt(ss / (n - 1));
  return sd > 0 ? mean / (sd / Math.sqrt(n)) : null;
}

/** `offset` shifts the clustered t-stat's null hypothesis (event mean =
 *  baseline mean instead of 0); everything else is unaffected. */
export function summarize(vals: number[], months?: string[], offset = 0): FwdStats | null {
  const n = vals.length;
  if (n === 0) return null;
  const s = [...vals].sort((a, b) => a - b);
  const mean = vals.reduce((a, b) => a + b, 0) / n;
  let tClust: number | null = null;
  if (months && months.length === n) {
    const by = new Map<string, { s: number; c: number }>();
    for (let i = 0; i < n; i++) {
      const e = by.get(months[i]) ?? { s: 0, c: 0 };
      e.s += vals[i]; e.c++;
      by.set(months[i], e);
    }
    const cm = [...by.values()].map((e) => e.s / e.c - offset);
    tClust = cm.length >= 5 ? tOf(cm) : null;
  }
  return {
    n, mean,
    median: quantileSorted(s, 0.5),
    p25: quantileSorted(s, 0.25),
    p75: quantileSorted(s, 0.75),
    hit: (vals.filter((v) => v > 0).length / n) * 100,
    t: tOf(vals),
    tClust,
  };
}

function lite(vals: number[]): { n: number; mean: number; median: number; hit: number } | null {
  if (!vals.length) return null;
  const s = [...vals].sort((a, b) => a - b);
  return {
    n: vals.length,
    mean: vals.reduce((a, b) => a + b, 0) / vals.length,
    median: quantileSorted(s, 0.5),
    hit: (vals.filter((v) => v > 0).length / vals.length) * 100,
  };
}

const fin = (v: number) => Number.isFinite(v);
const orNull = (v: number) => (Number.isFinite(v) ? v : null);

// ── Trailing percentile (sliding Fenwick tree over value ranks) ──────────────

/** out[i] = percentile of vals[i] among the finite values in [i-L, i-1]
 *  (mid-rank for ties), NaN until `minHist` history values exist. */
export function trailingPercentile(vals: Float64Array, L: number, minHist: number): Float64Array {
  const n = vals.length;
  const out = new Float64Array(n).fill(NaN);
  const finiteVals: number[] = [];
  for (let i = 0; i < n; i++) if (fin(vals[i])) finiteVals.push(vals[i]);
  if (finiteVals.length <= minHist) return out;
  finiteVals.sort((a, b) => a - b);
  const uniq: number[] = [];
  for (const v of finiteVals) if (!uniq.length || uniq[uniq.length - 1] !== v) uniq.push(v);
  const m = uniq.length;
  const rank = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    if (!fin(vals[i])) { rank[i] = 0; continue; }
    let lo = 0, hi = m - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (uniq[mid] < vals[i]) lo = mid + 1; else hi = mid; }
    rank[i] = lo + 1; // 1-based
  }
  const bit = new Float64Array(m + 1);
  const add = (r: number, d: number) => { for (; r <= m; r += r & -r) bit[r] += d; };
  const prefix = (r: number) => { let s = 0; for (; r > 0; r -= r & -r) s += bit[r]; return s; };
  let count = 0;
  for (let i = 0; i < n; i++) {
    const inIdx = i - 1;
    if (inIdx >= 0 && rank[inIdx] > 0) { add(rank[inIdx], 1); count++; }
    const outIdx = i - 1 - L;
    if (outIdx >= 0 && rank[outIdx] > 0) { add(rank[outIdx], -1); count--; }
    if (rank[i] > 0 && count >= minHist) {
      const less = prefix(rank[i] - 1);
      const eq = prefix(rank[i]) - less;
      out[i] = ((less + 0.5 * eq) / count) * 100;
    }
  }
  return out;
}

// ── Preparation ──────────────────────────────────────────────────────────────

interface PrepTicker {
  inp: AttrSeriesInput;
  n: number;
  /** Global date index of each local bar. */
  g: Int32Array;
  f: Record<AttrField, Float64Array>;
  st: Int8Array; // index into ATTR_STATES, -1 = undefined
  /** Cumulative log return (not ×100) of the equal-weight index of the other
   *  names in the group / the scope, indexed by GLOBAL date. null = < 2 others. */
  peerCum: Float64Array | null;
  scopeCum: Float64Array | null;
  /** Mean log-% return per bar over the full history (own-drift benchmark). */
  drift: number;
}

interface Prepared {
  key: string;
  window: number;
  dates: string[]; // global sorted union
  tickers: PrepTicker[];
  maxDate: string;
}

function medianExcluding(sorted: number[], p: number): number {
  const m = sorted.length - 1;
  const at = (j: number) => sorted[j < p ? j : j + 1];
  if (m <= 0) return NaN;
  return m % 2 ? at((m - 1) / 2) : (at(m / 2 - 1) + at(m / 2)) / 2;
}

export function prepare(inputs: AttrSeriesInput[], p: PrepParams): Prepared {
  const W = Math.max(2, Math.round(p.window));
  const L = p.histLen ?? 1260;
  const minHist = p.minHist ?? 252;
  const thr = p.shareThreshold;

  const dateSet = new Set<string>();
  for (const t of inputs) for (const d of t.dates) dateSet.add(d);
  const dates = [...dateSet].sort();
  const D = dates.length;
  const gOf = new Map<string, number>();
  dates.forEach((d, i) => gOf.set(d, i));

  const tickers: PrepTicker[] = inputs.map((inp) => {
    const n = inp.dates.length;
    const g = new Int32Array(n);
    for (let i = 0; i < n; i++) g[i] = gOf.get(inp.dates[i]) ?? -1;
    const mk = () => new Float64Array(n).fill(NaN);
    const f = Object.fromEntries(FIELD_KEYS.map((k) => [k, mk()])) as Record<AttrField, Float64Array>;
    const st = new Int8Array(n).fill(-1);
    const { close: c, multiple: mu, estimate: e } = inp;
    for (let i = W; i < n; i++) {
      const j = i - W;
      if (!(c[j] > 0 && mu[j] > 0 && e[j] > 0 && c[i] > 0 && mu[i] > 0 && e[i] > 0)) continue;
      const tot = Math.log(c[i] / c[j]) * 100;
      const mult = Math.log(mu[i] / mu[j]) * 100;
      const est = Math.log(e[i] / e[j]) * 100;
      f.tot[i] = tot; f.mult[i] = mult; f.est[i] = est;
      const denom = Math.abs(mult) + Math.abs(est);
      if (denom > 1e-9) f.multShare[i] = (Math.abs(mult) / denom) * 100;
      st[i] = ATTR_STATES.indexOf(classifyAttrState({ est, mult }, thr));
    }
    f.multPct = trailingPercentile(f.mult, L, minHist);
    f.estPct = trailingPercentile(f.est, L, minHist);
    const level = new Float64Array(n);
    for (let i = 0; i < n; i++) level[i] = mu[i] > 0 ? mu[i] : NaN;
    f.levelPct = trailingPercentile(level, L, minHist);
    let drift = 0;
    if (n > 1 && c[0] > 0 && c[n - 1] > 0) drift = (Math.log(c[n - 1] / c[0]) * 100) / (n - 1);
    return { inp, n, g, f, st, peerCum: null, scopeCum: null, drift };
  });

  // Local bar index per global date (−1 = no bar), and own daily log return.
  const loc: Int32Array[] = tickers.map((t) => {
    const a = new Int32Array(D).fill(-1);
    for (let i = 0; i < t.n; i++) if (t.g[i] >= 0) a[t.g[i]] = i;
    return a;
  });
  const ret: Float64Array[] = tickers.map((t) => {
    const r = new Float64Array(D).fill(NaN);
    const c = t.inp.close;
    for (let i = 1; i < t.n; i++) if (t.g[i] >= 0 && c[i] > 0 && c[i - 1] > 0) r[t.g[i]] = Math.log(c[i] / c[i - 1]);
    return r;
  });

  const groups = new Map<string, number[]>();
  tickers.forEach((t, k) => {
    const key = t.inp.group || "—";
    const arr = groups.get(key) ?? [];
    arr.push(k);
    groups.set(key, arr);
  });

  // Equal-weight index of the OTHER members (self excluded), cumulated over
  // global dates. One pass per member set: daily sums/counts, then per member
  // subtract its own return.
  const buildExSelfCum = (members: number[]) => {
    const sum = new Float64Array(D), cnt = new Int32Array(D);
    for (const k of members) {
      const r = ret[k];
      for (let d = 0; d < D; d++) if (fin(r[d])) { sum[d] += r[d]; cnt[d]++; }
    }
    const out = new Map<number, Float64Array>();
    for (const k of members) {
      const r = ret[k];
      const cum = new Float64Array(D);
      let acc = 0;
      for (let d = 0; d < D; d++) {
        const own = fin(r[d]);
        const c = cnt[d] - (own ? 1 : 0);
        if (c > 0) acc += (sum[d] - (own ? r[d] : 0)) / c;
        cum[d] = acc;
      }
      out.set(k, cum);
    }
    return out;
  };
  if (tickers.length >= 3) {
    const all = tickers.map((_, k) => k);
    const scope = buildExSelfCum(all);
    for (const k of all) tickers[k].scopeCum = scope.get(k)!;
  }
  for (const members of groups.values()) {
    if (members.length < 3) continue;
    const cums = buildExSelfCum(members);
    for (const k of members) tickers[k].peerCum = cums.get(k)!;
  }

  // Peer-relative contributions: value minus the median of the other members
  // with a value on the same date (needs ≥ 2 others).
  for (const members of groups.values()) {
    if (members.length < 3) continue;
    for (const [src, dst] of [["mult", "multVsPeers"], ["est", "estVsPeers"]] as const) {
      const vals: number[] = [];
      const who: number[] = [];
      for (let d = 0; d < D; d++) {
        vals.length = 0; who.length = 0;
        for (const k of members) {
          const li = loc[k][d];
          if (li < 0) continue;
          const v = tickers[k].f[src][li];
          if (fin(v)) { vals.push(v); who.push(k); }
        }
        if (vals.length < 3) continue;
        const sorted = [...vals].sort((a, b) => a - b);
        for (let q = 0; q < who.length; q++) {
          const pos = sorted.indexOf(vals[q]);
          const med = medianExcluding(sorted, pos);
          const t = tickers[who[q]];
          t.f[dst][loc[who[q]][d]] = vals[q] - med;
        }
      }
    }
  }

  let maxDate = "";
  for (const t of tickers) if (t.n && t.inp.dates[t.n - 1] > maxDate) maxDate = t.inp.dates[t.n - 1];
  return { key: prepKey(p), window: W, dates, tickers, maxDate };
}

export function prepKey(p: PrepParams): string {
  return `${Math.round(p.window)}|${p.shareThreshold}|${p.histLen ?? 1260}|${p.minHist ?? 252}`;
}

// ── Forward returns ──────────────────────────────────────────────────────────

function fwdValue(t: PrepTicker, i: number, h: number, m: AttrMeasure): number {
  const j = i + h;
  if (j >= t.n) return NaN;
  const c = t.inp.close;
  if (!(c[i] > 0 && c[j] > 0)) return NaN;
  const r = Math.log(c[j] / c[i]) * 100;
  switch (m) {
    case "abs": return r;
    case "drift": return r - t.drift * h;
    case "peers": {
      if (!t.peerCum || t.g[i] < 0 || t.g[j] < 0) return NaN;
      return r - (t.peerCum[t.g[j]] - t.peerCum[t.g[i]]) * 100;
    }
    case "scope": {
      if (!t.scopeCum || t.g[i] < 0 || t.g[j] < 0) return NaN;
      return r - (t.scopeCum[t.g[j]] - t.scopeCum[t.g[i]]) * 100;
    }
  }
}

function condAt(t: PrepTicker, i: number, cond: AttrCondition, stateSet: Set<number>): boolean {
  if (i < 0 || i >= t.n) return false;
  if (stateSet.size && !stateSet.has(t.st[i])) return false;
  for (const cl of cond.clauses) {
    const v = t.f[cl.field][i];
    if (!fin(v)) return false;
    if (cl.op === "gte" ? v < cl.value : v > cl.value) return false;
  }
  return true;
}

function firstIndexOnOrAfter(dates: string[], start: string): number {
  if (!start) return 0;
  let lo = 0, hi = dates.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (dates[mid] < start) lo = mid + 1; else hi = mid; }
  return lo;
}

function staleCut(maxDate: string): string {
  if (!maxDate) return "";
  const d = new Date(`${maxDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 30);
  return d.toISOString().slice(0, 10);
}

// ── Screen ───────────────────────────────────────────────────────────────────

const STATE_STEP = 5; // sample every 5 bars for the state history columns

export function computeScreen(P: Prepared, p: ScreenParams): ScreenResult {
  const h = Math.max(1, Math.round(p.horizon));
  // Pooled per-state forward values across the scope.
  const pooled: number[][] = ATTR_STATES.map(() => []);
  const ownByTicker: number[][][] = P.tickers.map(() => ATTR_STATES.map(() => []));
  P.tickers.forEach((t, k) => {
    const start = Math.max(P.window, firstIndexOnOrAfter(t.inp.dates, p.startDate));
    for (let i = start; i + h < t.n; i += STATE_STEP) {
      const s = t.st[i];
      if (s < 0) continue;
      const v = fwdValue(t, i, h, p.measure);
      if (!fin(v)) continue;
      pooled[s].push(v);
      ownByTicker[k][s].push(v);
    }
  });
  const pooledStats = pooled.map((v) => (v.length >= 20 ? lite(v) : null));

  const rows: ScreenRow[] = [];
  P.tickers.forEach((t, k) => {
    const i = t.n - 1;
    if (i < P.window) return;
    const values = Object.fromEntries(FIELD_KEYS.map((key) => [key, orNull(t.f[key][i])])) as Record<AttrField, number | null>;
    if (values.tot == null) return;
    const s = t.st[i];
    let days = 0;
    if (s >= 0) for (let j = i; j >= 0 && t.st[j] === s; j--) days++;
    const own = s >= 0 && ownByTicker[k][s].length >= 8 ? lite(ownByTicker[k][s]) : null;
    rows.push({
      ticker: t.inp.ticker,
      group: t.inp.group || "—",
      basis: t.inp.basis,
      date: t.inp.dates[i],
      values,
      state: s >= 0 ? ATTR_STATES[s] : null,
      stateDays: days,
      own: own ? { n: own.n, median: own.median, hit: own.hit } : null,
      all: s >= 0 && pooledStats[s] ? { n: pooledStats[s]!.n, median: pooledStats[s]!.median, hit: pooledStats[s]!.hit } : null,
    });
  });
  return { rows, maxDate: P.maxDate };
}

// ── Study ────────────────────────────────────────────────────────────────────

const BASE_STEP = 10;

export function computeStudy(P: Prepared, p: StudyParams): StudyResult {
  const horizons = [...new Set(p.horizons.map((h) => Math.max(1, Math.round(h))))].sort((a, b) => a - b);
  const H = horizons[horizons.length - 1] ?? 63;
  const stateSet = new Set(p.cond.states.map((s) => ATTR_STATES.indexOf(s)).filter((x) => x >= 0));
  const cooldown = Math.max(1, Math.round(p.cooldown));
  const cut = staleCut(P.maxDate);

  type Ev = { k: number; i: number; date: string };
  const evs: Ev[] = [];
  const firingNow: StudyResult["firingNow"] = [];
  const hasCond = p.cond.clauses.length > 0 || stateSet.size > 0;

  P.tickers.forEach((t, k) => {
    if (!hasCond) return;
    const start = Math.max(P.window, firstIndexOnOrAfter(t.inp.dates, p.startDate));
    let last = -Infinity;
    let prev = start > 0 ? condAt(t, start - 1, p.cond, stateSet) : false;
    for (let i = start; i < t.n; i++) {
      const on = condAt(t, i, p.cond, stateSet);
      if (on && (!p.edgeOnly || !prev) && i - last >= cooldown) {
        evs.push({ k, i, date: t.inp.dates[i] });
        last = i;
      }
      prev = on;
    }
    const li = t.n - 1;
    if (li >= 0 && condAt(t, li, p.cond, stateSet)) {
      let days = 0;
      for (let j = li; j >= 0 && condAt(t, j, p.cond, stateSet); j--) days++;
      firingNow.push({
        ticker: t.inp.ticker, group: t.inp.group || "—", date: t.inp.dates[li], days,
        stale: !!cut && t.inp.dates[li] < cut,
        tot: orNull(t.f.tot[li]), mult: orNull(t.f.mult[li]), est: orNull(t.f.est[li]),
      });
    }
  });
  evs.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const mkRec = <T,>(make: () => T) => Object.fromEntries(MEASURES.map((m) => [m, make()])) as Record<AttrMeasure, T>;

  // Event forward values per measure × horizon.
  const vals = mkRec(() => horizons.map(() => [] as number[]));
  const months = mkRec(() => horizons.map(() => [] as string[]));
  const events: StudyEvent[] = evs.map((e) => {
    const t = P.tickers[e.k];
    const fwd = mkRec(() => [] as (number | null)[]);
    for (const m of MEASURES) {
      horizons.forEach((h, hi) => {
        const v = fwdValue(t, e.i, h, m);
        fwd[m].push(orNull(v));
        if (fin(v)) { vals[m][hi].push(v); months[m][hi].push(e.date.slice(0, 7)); }
      });
    }
    const s = t.st[e.i];
    return {
      ticker: t.inp.ticker, group: t.inp.group || "—", date: e.date,
      tot: orNull(t.f.tot[e.i]), mult: orNull(t.f.mult[e.i]), est: orNull(t.f.est[e.i]),
      state: s >= 0 ? ATTR_STATES[s] : null,
      fwd,
    };
  });
  // Unconditional baseline: every BASE_STEP-th bar of every name in the window.
  const bVals = mkRec(() => horizons.map(() => [] as number[]));
  const bMonths = mkRec(() => horizons.map(() => [] as string[]));
  const bPathSum = mkRec(() => new Float64Array(H + 1));
  const bPathCnt = mkRec(() => new Int32Array(H + 1));
  P.tickers.forEach((t) => {
    const start = Math.max(P.window, firstIndexOnOrAfter(t.inp.dates, p.startDate));
    for (let i = start; i < t.n - 1; i += BASE_STEP) {
      for (const m of MEASURES) {
        horizons.forEach((h, hi) => {
          const v = fwdValue(t, i, h, m);
          if (fin(v)) { bVals[m][hi].push(v); bMonths[m][hi].push(t.inp.dates[i].slice(0, 7)); }
        });
        for (let kk = 0; kk <= H && i + kk < t.n; kk++) {
          const v = kk === 0 ? 0 : fwdValue(t, i, kk, m);
          if (fin(v)) { bPathSum[m][kk] += v; bPathCnt[m][kk]++; }
        }
      }
    }
  });
  const baseline = mkRec(() => [] as (FwdStats | null)[]);
  for (const m of MEASURES) baseline[m] = horizons.map((_, hi) => summarize(bVals[m][hi], bMonths[m][hi]));
  // Event stats; tClust tests the edge over the baseline mean.
  const stats = mkRec(() => [] as (FwdStats | null)[]);
  for (const m of MEASURES) {
    stats[m] = horizons.map((_, hi) => summarize(vals[m][hi], months[m][hi], baseline[m][hi]?.mean ?? 0));
  }

  // Path after the trigger.
  const path = mkRec(() => [] as StudyResult["path"]["abs"]);
  for (const m of MEASURES) {
    const col: number[] = [];
    for (let kk = 0; kk <= H; kk++) {
      col.length = 0;
      for (const e of evs) {
        const t = P.tickers[e.k];
        const v = kk === 0 ? 0 : fwdValue(t, e.i, kk, m);
        if (fin(v)) col.push(v);
      }
      if (!col.length) break;
      const s = [...col].sort((a, b) => a - b);
      path[m].push({
        k: kk,
        mean: col.reduce((a, b) => a + b, 0) / col.length,
        median: quantileSorted(s, 0.5),
        p25: quantileSorted(s, 0.25),
        p75: quantileSorted(s, 0.75),
        base: bPathCnt[m][kk] ? bPathSum[m][kk] / bPathCnt[m][kk] : NaN,
        n: col.length,
      });
    }
  }

  // Breakdowns.
  const breakdown = (keyOf: (e: StudyEvent) => string): BreakdownRow[] => {
    const by = new Map<string, StudyEvent[]>();
    for (const e of events) {
      const key = keyOf(e);
      const arr = by.get(key) ?? [];
      arr.push(e);
      by.set(key, arr);
    }
    return [...by.entries()].map(([key, es]) => {
      const st = mkRec(() => [] as BreakdownRow["stats"]["abs"]);
      for (const m of MEASURES) {
        st[m] = horizons.map((_, hi) => lite(es.map((e) => e.fwd[m][hi]).filter((v): v is number => v != null)));
      }
      return { key, n: es.length, lastDate: es[es.length - 1].date, stats: st };
    });
  };

  const maxEvents = p.maxEvents ?? 3000;
  return {
    horizons,
    nEvents: events.length,
    nTickers: new Set(events.map((e) => e.ticker)).size,
    firstDate: events[0]?.date ?? "",
    lastDate: events[events.length - 1]?.date ?? "",
    stats, baseline, path,
    dist: vals,
    byGroup: breakdown((e) => e.group),
    byTicker: breakdown((e) => e.ticker),
    byYear: breakdown((e) => e.date.slice(0, 4)),
    events: events.slice(-maxEvents).reverse(),
    firingNow: firingNow.sort((a, b) => a.days - b.days),
    maxDate: P.maxDate,
  };
}

/** Every past trigger date for one ticker (Charts markers). */
export function triggerDates(P: Prepared, ticker: string, p: StudyParams): string[] {
  const t = P.tickers.find((x) => x.inp.ticker === ticker);
  if (!t) return [];
  const stateSet = new Set(p.cond.states.map((s) => ATTR_STATES.indexOf(s)).filter((x) => x >= 0));
  const start = Math.max(P.window, firstIndexOnOrAfter(t.inp.dates, p.startDate));
  const out: string[] = [];
  let last = -Infinity;
  let prev = start > 0 ? condAt(t, start - 1, p.cond, stateSet) : false;
  for (let i = start; i < t.n; i++) {
    const on = condAt(t, i, p.cond, stateSet);
    if (on && (!p.edgeOnly || !prev) && i - last >= Math.max(1, p.cooldown)) { out.push(t.inp.dates[i]); last = i; }
    prev = on;
  }
  return out;
}

// ── Engine (held by the worker, or inline as the fallback) ───────────────────

export interface AttrEngine {
  load(inputs: AttrSeriesInput[]): { n: number };
  screen(p: ScreenParams): ScreenResult;
  study(p: StudyParams): StudyResult;
  triggers(a: { ticker: string; params: StudyParams }): string[];
}

export function createAttrEngine(): AttrEngine {
  let inputs: AttrSeriesInput[] = [];
  let prep: Prepared | null = null;
  const ensure = (p: PrepParams) => {
    const key = prepKey(p);
    if (!prep || prep.key !== key) prep = prepare(inputs, p);
    return prep;
  };
  return {
    load(list) { inputs = list; prep = null; return { n: list.length }; },
    screen(p) { return computeScreen(ensure(p), p); },
    study(p) { return computeStudy(ensure(p), p); },
    triggers({ ticker, params }) { return triggerDates(ensure(params), ticker, params); },
  };
}
