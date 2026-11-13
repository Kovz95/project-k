// Bull / bear P/FFO multiple — the pure engine (docs/bull-bear-multiple-plan.md, phase B0).
//
// For each name: a bear and a bull multiple from four independent anchors, a
// blend (median of the usable anchors), the implied prices at today's consensus
// (multiple only — the estimate is held flat) and Skew = upside ÷ |downside|.
//
//   A  own      forward re-rates from similar starting percentiles (own history)
//   B  peer     the premium to the peer median (exclude-self) back inside its range
//   C  growth   Theil–Sen ln(P/FFO) ~ FY2/FY1 growth across the peer group today
//   D  rates    Δln(multiple) on Δ10Y beta × a typical 12-month 10Y move
//
// Two multiple series per name:
//   • `ntm` — the constant-maturity (next-twelve-months) P/FFO: close ÷
//     (w·FFO FY1 + (1−w)·FFO FY2), w = share of the current fiscal year still
//     to run (ntmEstimate). The time-series anchors (A, D), the own-history
//     percentile and the realised re-rate read `ntm` CHANGES. Why not the raw
//     FY1 multiple: it steps down by the FY1→FY2 growth spread at every
//     February roll (a 3M/6M window may or may not cross one). Why not the
//     chain-linked (lib/attribution applyRollAdjust) multiple: it removes the
//     step by rescaling history, so it DRIFTS UP by FFO growth every year
//     (PLD: 37× → 13× in 2010) — anchor A then booked growth-driven price
//     drift as re-rating (B0 spot check: mids +4–9% above today). NTM has
//     neither the step nor the drift. LTM: ntm = raw (no roll).
//   • `raw` — the multiple as it printed that day, on the user's chosen basis
//     (FY1 / FY2 / LTM). Today's level and the same-day cross-sections (B
//     premium, C fit) use `raw`.
// Every anchor returns multiples on the RAW scale (time-series ratios applied to
// today's raw multiple), so the blend, prices and Skew are on one scale.
//
// Point-in-time: every function takes an as-of index and reads only data at or
// before it (the per-bar percentile and premium series are causal), so the
// same code drives today's rows and the walk-forward calibration.
//
// Pure — no DOM, no dataService — so the worker and scripts/test-bull-bear.ts share it.

import { quantile } from "./valuationContext";
import { PEER_GROUP_KEYS, type PeerGroupKey } from "./classTaxonomy";

// ── Types ────────────────────────────────────────────────────────────────────

export type AnchorKey = "own" | "peer" | "growth" | "rates";
export const ANCHOR_KEYS: AnchorKey[] = ["own", "peer", "growth", "rates"];
export const ANCHOR_LABELS: Record<AnchorKey, string> = {
  own: "Own history",
  peer: "Peer-relative",
  growth: "Growth-justified",
  rates: "Rates",
};

/** One name's aligned daily inputs (ascending dates, all arrays the same length). */
export interface BBTickerInput {
  ticker: string;
  dates: string[];
  close: number[];
  /** P/FFO as printed (cross-sections, today's level). */
  raw: number[];
  /** Constant-maturity NTM P/FFO (time-series changes; see the header). Same as raw for LTM. */
  ntm: number[];
  /** FFO FY2 / FFO FY1 − 1 that day (NaN when missing). */
  growth: number[];
}

export interface BBMeta {
  ticker: string;
  subindustry?: string;
  industry?: string;
  industryGroup?: string;
  sector?: string;
}

export interface RateSeries { dates: string[]; values: number[] }

export interface BBSettings {
  /** Bear / bull quantiles of each anchor's distribution. */
  qLo: number;
  qHi: number;
  /** Forward horizon in bars. */
  horizon: number;
  /** Lookback in bars (history each anchor may read). */
  lookback: number;
  /** Anchor A: ± percentile points for "similar starting point". */
  pctBand: number;
  /** Anchor A: minimum independent windows before widening the band. */
  minIndep: number;
  /** Minimum bars of history for the own-history percentile / anchors A, B, D. */
  minHistory: number;
  /** Peer level to start from; steps up PEER_GROUP_KEYS until minPeers. */
  peerLevel: PeerGroupKey;
  minPeers: number;
  /** Anchor C: minimum names in the cross-sectional fit (steps up the taxonomy). */
  minFit: number;
  /** Anchor C usable only when R² ≥ this and slope > 0. */
  minR2: number;
  /** Anchor D: change window in bars (13 weeks) and weekly sampling step. */
  rateWindow: number;
  rateStep: number;
  /** Anchor D shock: "hist" = qHi of |Δ10Y over the horizon| in the lookback, or a fixed number of bp. */
  rateShock: "hist" | number;
  /** Blend: anchors' mids spread wider than this fraction of M0 → disagree. */
  disagreeAt: number;
  /** Widen the blended bear case: bear = m0 · exp(k · ln(bear / m0)) for a bear below today
   *  (k = 1 off). B3 found the 20/80 blend too mild on the downside (26.9% fell below vs 20%). */
  bearWiden?: number;
  /** Explicit peer list (e.g. a basket) instead of the taxonomy. */
  peerTickers?: string[];
}

export const DEFAULT_BB_SETTINGS: BBSettings = {
  qLo: 0.2,
  qHi: 0.8,
  horizon: 252,
  lookback: 2520,
  pctBand: 10,
  minIndep: 3,
  minHistory: 756,
  peerLevel: "subindustry",
  minPeers: 5,
  minFit: 8,
  minR2: 0.1,
  rateWindow: 65,
  rateStep: 5,
  rateShock: "hist",
  disagreeAt: 0.25,
  bearWiden: 1,
};

export interface Anchor {
  key: AnchorKey;
  /** Raw-scale multiples. NaN when the anchor could not be computed. */
  bear: number;
  mid: number;
  bull: number;
  /** Included in the blend. */
  ok: boolean;
  /** Sample size (anchor-specific: windows, days, names, weeks). */
  n: number;
  note: string;
  /** Anchor-specific diagnostics. */
  extra?: Record<string, number | string>;
  /** Outcome distribution as multiples on the raw scale (sorted, ≤ 101 quantiles) — the lens histogram. */
  samples?: number[];
}

/** ≤ 101 evenly spaced quantiles of a sorted array (keeps payloads small). */
function quantileSamples(sorted: number[], scale: (x: number) => number): number[] {
  if (!sorted.length) return [];
  const k = Math.min(101, sorted.length);
  return Array.from({ length: k }, (_, i) => scale(quantile(sorted, k === 1 ? 0.5 : i / (k - 1))));
}

export interface BBRow {
  ticker: string;
  date: string;
  close: number;
  /** Today's raw multiple and the implied consensus estimate (close ÷ m0). */
  m0: number;
  est: number;
  /** Own-history percentile of today's multiple (ntm series, lookback window). */
  pct: number;
  anchors: Record<AnchorKey, Anchor>;
  /** Blended bear after any widening (`bearRaw` = before). */
  bear: number;
  bearRaw: number;
  mid: number;
  bull: number;
  /** Implied % price moves to the blended bear / mid / bull. */
  down: number;
  toMid: number;
  up: number;
  bearPrice: number;
  bullPrice: number;
  /** up ÷ max(downside, SKEW_MIN_DOWN) — a bear case at or above today counts as the floor. */
  skew: number;
  /** Spread of the ok anchors' mids as a fraction of m0. */
  spread: number;
  disagree: boolean;
  nOk: number;
  peers: string[];
  peerLevel: string;
}

/** Skew floor on the downside (percentage points): a bear case a hair under today
 *  would otherwise send up ÷ |down| into the hundreds (B2: 107.75 on one name). */
export const SKEW_MIN_DOWN = 2;

/** The blended bear widened by `k` in log space (only when it is below today). */
export function widenBear(m0: number, bear: number, k: number): number {
  if (!fin(m0) || !fin(bear) || m0 <= 0 || bear <= 0 || bear >= m0 || !(k > 0) || k === 1) return bear;
  return m0 * Math.exp(k * Math.log(bear / m0));
}

/** The widening k that puts `qLo` of realised re-rates below the bear case: smallest k in
 *  [0.5, 4] (step 0.01) with share(realised < (bear/m0)^k) ≤ qLo. `pairs` = [realised, bear/m0]. */
export function fitBearWiden(pairs: [number, number][], qLo: number): number | null {
  if (pairs.length < 50) return null;
  const n = pairs.length;
  for (let k = 0.5; k <= 4.0001; k += 0.01) {
    let below = 0;
    for (const [r, br] of pairs) if (r < (br < 1 && br > 0 ? Math.pow(br, k) : br)) below++;
    if (below / n <= qLo) return Math.round(k * 100) / 100;
  }
  return 4;
}

// ── Small helpers ────────────────────────────────────────────────────────────

const fin = (x: number) => Number.isFinite(x);
const sortedFinite = (v: number[]) => v.filter(fin).sort((a, b) => a - b);

function median(v: number[]): number {
  const s = sortedFinite(v);
  return s.length ? quantile(s, 0.5) : NaN;
}

/** Implied % PRICE move to re-rate m0 → target (direct multiple; = lib/valuationRerate impliedMoveToMultiple "direct"). */
export function impliedMove(m0: number, target: number): number {
  if (!fin(m0) || !fin(target) || m0 <= 0 || target <= 0) return NaN;
  return (target / m0 - 1) * 100;
}

/** Last index with dates[i] <= date (−1 when none). */
export function indexAtOrBefore(dates: string[], date: string): number {
  let lo = 0, hi = dates.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] <= date) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

const dayNum = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5;

/** Index of `date` in a name's series, allowing a stale last print of up to `maxDays` calendar days. */
export function indexAsOf(dates: string[], date: string, maxDays = 10): number {
  const i = indexAtOrBefore(dates, date);
  if (i < 0) return -1;
  return dayNum(date) - dayNum(dates[i]) <= maxDays ? i : -1;
}

// ── Constant-maturity (NTM) estimate ─────────────────────────────────────────

/**
 * NTM estimate on each date: w·FY1 + (1−w)·FY2, w = (next roll − t) ÷ (next
 * roll − previous roll), the share of the current fiscal year still to run.
 * Continuous across a roll: just before it w → 0 (= old FY2), on it w = 1
 * (= new FY1, the same fiscal year). Before the first / after the last known
 * roll the cycle is extended by 365 days. NaN where FY1 or FY2 is missing;
 * null when there are no roll dates (the caller keeps the raw multiple).
 */
export function ntmEstimate(dates: string[], fy1: number[], fy2: number[], rollDates: string[]): number[] | null {
  const rolls = [...new Set(rollDates)].sort().map(dayNum);
  if (!rolls.length) return null;
  const out: number[] = [];
  let k = 0; // first roll index with roll > t
  for (let i = 0; i < dates.length; i++) {
    const t = dayNum(dates[i]);
    while (k < rolls.length && rolls[k] <= t) k++;
    let prev: number, next: number;
    if (k === 0) { next = rolls[0]; prev = next - 365; while (prev > t) { next = prev; prev -= 365; } }
    else if (k === rolls.length) { prev = rolls[k - 1]; next = prev + 365; while (next <= t) { prev = next; next += 365; } }
    else { prev = rolls[k - 1]; next = rolls[k]; }
    const w = Math.min(1, Math.max(0, (next - t) / (next - prev)));
    const a = fy1[i], b = fy2[i];
    out.push(fin(a) && fin(b) && a > 0 && b > 0 ? w * a + (1 - w) * b : NaN);
  }
  return out;
}

const emptyAnchor = (key: AnchorKey, note: string, n = 0): Anchor => ({ key, bear: NaN, mid: NaN, bull: NaN, ok: false, n, note });

// ── Causal rolling percentile (Fenwick over value ranks) ─────────────────────

/**
 * Own-history percentile of each bar within its trailing `window` bars
 * (the bar itself included): strictly-below ÷ (n − 1) × 100 — the
 * lib/valuationContext convention. NaN until `minBars` finite values are in
 * the window. O(n log n).
 */
export function rollingPercentile(values: number[], window: number, minBars: number): Float64Array {
  const n = values.length;
  const out = new Float64Array(n).fill(NaN);
  const uniq = sortedFinite(values).filter((v, i, a) => i === 0 || v !== a[i - 1]);
  const rankOf = (v: number) => {
    let lo = 0, hi = uniq.length - 1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (uniq[m] < v) lo = m + 1; else hi = m - 1; }
    return lo; // 0-based rank of v
  };
  const tree = new Float64Array(uniq.length + 1);
  const add = (r: number, d: number) => { for (let i = r + 1; i <= uniq.length; i += i & -i) tree[i] += d; };
  const below = (r: number) => { let s = 0; for (let i = r; i > 0; i -= i & -i) s += tree[i]; return s; }; // count of ranks < r
  let count = 0;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (fin(v)) { add(rankOf(v), 1); count++; }
    const drop = i - window;
    if (drop >= 0 && fin(values[drop])) { add(rankOf(values[drop]), -1); count--; }
    if (fin(v) && count >= Math.max(2, minBars)) out[i] = (below(rankOf(v)) / (count - 1)) * 100;
  }
  return out;
}

// ── Prepared per-name state (causal series computed once) ────────────────────

export interface BBPrepared {
  input: BBTickerInput;
  /** Own-history percentile of ntm per bar (lookback window). */
  pct: Float64Array;
  /** 10Y forward-filled onto the name's dates (NaN before the first print). */
  rate: Float64Array;
}

/** 10Y on the name's dates, carried forward (FRED skips holidays). */
export function rateOnDates(dates: string[], rates: RateSeries | null): Float64Array {
  const out = new Float64Array(dates.length).fill(NaN);
  if (!rates || !rates.dates.length) return out;
  let j = 0, cur = NaN;
  for (let i = 0; i < dates.length; i++) {
    while (j < rates.dates.length && rates.dates[j] <= dates[i]) { if (fin(rates.values[j])) cur = rates.values[j]; j++; }
    out[i] = cur;
  }
  return out;
}

/** Lazy: a name that only serves as a peer never needs its percentile or 10Y
 *  series, so a one-subject context costs ~the peer premium, not 92 percentiles. */
export function prepareTicker(input: BBTickerInput, rates: RateSeries | null, s: BBSettings): BBPrepared {
  let pct: Float64Array | null = null, rate: Float64Array | null = null;
  return {
    input,
    get pct() { return (pct ??= rollingPercentile(input.ntm, s.lookback, Math.min(s.minHistory, 252))); },
    get rate() { return (rate ??= rateOnDates(input.dates, rates)); },
  };
}

// ── Anchor A: own history, forward re-rates from similar starting points ─────

export function anchorOwn(p: BBPrepared, d: number, s: BBSettings): Anchor {
  const { ntm, raw } = p.input;
  const h = s.horizon;
  const m0 = raw[d];
  const nowPct = p.pct[d];
  const lo = Math.max(0, d - s.lookback);
  if (!fin(m0) || m0 <= 0 || d - lo < s.minHistory) return emptyAnchor("own", "not enough history");
  if (!fin(nowPct)) return emptyAnchor("own", "no own-history percentile");
  // Candidate start bars: forward window fully observed by d.
  const starts: number[] = [];
  for (let t = lo; t + h <= d; t++) if (fin(ntm[t]) && ntm[t] > 0 && fin(ntm[t + h]) && ntm[t + h] > 0 && fin(p.pct[t])) starts.push(t);
  if (!starts.length) return emptyAnchor("own", "no completed forward windows");
  const pick = (band: number) => starts.filter((t) => Math.abs(p.pct[t] - nowPct) <= band);
  let used = pick(s.pctBand), bandUsed: string = `±${s.pctBand}`;
  const indep = (k: number) => k / h;
  if (indep(used.length) < s.minIndep) { used = pick(s.pctBand * 2); bandUsed = `±${s.pctBand * 2}`; }
  if (indep(used.length) < s.minIndep) { used = starts; bandUsed = "all"; }
  const r = used.map((t) => ntm[t + h] / ntm[t]).sort((a, b) => a - b);
  // Static extremes of the lookback (what Re-Rate's ↑Rich / ↓Cheap uses), on the raw scale via the ntm ratio.
  const hist = sortedFinite(ntm.slice(lo, d + 1));
  const ext = (q: number) => m0 * (quantile(hist, q) / ntm[d]);
  const ni = indep(r.length);
  return {
    key: "own",
    bear: m0 * quantile(r, s.qLo),
    mid: m0 * quantile(r, 0.5),
    bull: m0 * quantile(r, s.qHi),
    ok: ni >= 1,
    n: r.length,
    note: `${r.length} start days (~${ni.toFixed(1)} indep. windows) at pctile ${nowPct.toFixed(0)} ${bandUsed}`,
    extra: { pct: nowPct, band: bandUsed, indep: ni, p10: ext(0.1), p90: ext(0.9) },
    samples: quantileSamples(r, (x) => m0 * x),
  };
}

// ── Peer resolution ──────────────────────────────────────────────────────────

/** Peers of `ticker`: same class at `level`, stepping up PEER_GROUP_KEYS until
 *  `minPeers` of them are in `available`. Excludes the subject. */
export function resolvePeers(
  ticker: string,
  metas: Map<string, BBMeta>,
  available: Set<string>,
  level: PeerGroupKey,
  minPeers: number,
): { peers: string[]; level: string } {
  const me = metas.get(ticker);
  if (!me) return { peers: [], level: "" };
  const start = Math.max(0, PEER_GROUP_KEYS.indexOf(level));
  let best: { peers: string[]; level: string } = { peers: [], level: "" };
  for (let k = start; k < PEER_GROUP_KEYS.length; k++) {
    const key = PEER_GROUP_KEYS[k];
    const cls = me[key];
    if (!cls) continue;
    const peers: string[] = [];
    for (const [t, m] of metas) if (t !== ticker && available.has(t) && m[key] === cls) peers.push(t);
    best = { peers: peers.sort(), level: key };
    if (peers.length >= minPeers) break;
  }
  return best;
}

// ── Anchor B: premium to the peer median ─────────────────────────────────────

export interface PeerPremium {
  /** Peer median raw multiple on the subject's dates (NaN when too few peers that day). */
  peerMed: Float64Array;
  /** ln(subject raw / peer median). */
  prem: Float64Array;
  /** Peer median NTM multiple (the group's own re-rating, roll-free). */
  peerNtm: Float64Array;
}

/** Exclude-self peer median + log premium on the subject's dates. Peers
 *  contribute on exact date matches; minimum contributors per date adapts to the
 *  group size: max(1, min(3, peers)) — the 2026-07 small-group P/D guard. */
export function peerPremiumSeries(subject: BBTickerInput, peers: BBTickerInput[]): PeerPremium {
  const n = subject.dates.length;
  const peerMed = new Float64Array(n).fill(NaN);
  const prem = new Float64Array(n).fill(NaN);
  const peerNtm = new Float64Array(n).fill(NaN);
  const others = peers.filter((q) => q.ticker !== subject.ticker);
  if (!others.length) return { peerMed, prem, peerNtm };
  const minC = Math.max(1, Math.min(3, others.length));
  const maps = others.map((q) => { const m = new Map<string, number>(); q.dates.forEach((d, i) => { if (fin(q.raw[i]) && q.raw[i] > 0) m.set(d, i); }); return { m, q }; });
  const buf: number[] = [], bufN: number[] = [];
  for (let i = 0; i < n; i++) {
    buf.length = 0; bufN.length = 0;
    for (const { m, q } of maps) {
      const j = m.get(subject.dates[i]);
      if (j === undefined) continue;
      buf.push(q.raw[j]);
      if (fin(q.ntm[j]) && q.ntm[j] > 0) bufN.push(q.ntm[j]);
    }
    if (buf.length < minC) continue;
    buf.sort((a, b) => a - b);
    const med = quantile(buf, 0.5);
    peerMed[i] = med;
    if (bufN.length >= minC) { bufN.sort((a, b) => a - b); peerNtm[i] = quantile(bufN, 0.5); }
    const v = subject.raw[i];
    if (fin(v) && v > 0) prem[i] = Math.log(v / med);
  }
  return { peerMed, prem, peerNtm };
}

export function anchorPeer(pp: PeerPremium | null, subject: BBTickerInput, d: number, s: BBSettings, nPeers: number, level: string): Anchor {
  if (!pp || !nPeers) return emptyAnchor("peer", "no peers with P/FFO");
  // Today's peer multiple: the latest peer median within 5 bars of d.
  let pm = NaN;
  for (let k = d; k >= Math.max(0, d - 5); k--) if (fin(pp.peerMed[k])) { pm = pp.peerMed[k]; break; }
  if (!fin(pm)) return emptyAnchor("peer", "no peer median today");
  const lo = Math.max(0, d - s.lookback);
  const h = s.horizon;
  const hist: number[] = [];
  for (let k = lo; k <= d; k++) if (fin(pp.prem[k])) hist.push(pp.prem[k]);
  if (hist.length < Math.min(s.minHistory, 252)) return emptyAnchor("peer", `only ${hist.length} days of premium history`, hist.length);
  hist.sort((a, b) => a - b);
  const now = fin(pp.prem[d]) ? pp.prem[d] : NaN;
  const nowPctile = fin(now) ? (hist.filter((x) => x < now).length / Math.max(1, hist.length - 1)) * 100 : NaN;
  // Outcome per past window t: where the premium ended up (t+h) PLUS how much
  // the peer group itself re-rated over the window (NTM median change) — the
  // empirical joint, so the group's own moves are in the range (B0
  // calibration: holding the peer multiple flat left 37% inside a q20–q80 band).
  const x: number[] = [];
  for (let t = lo; t + h <= d; t++) {
    const p1 = pp.prem[t + h], a = pp.peerNtm[t], b = pp.peerNtm[t + h];
    if (fin(p1) && fin(a) && fin(b) && a > 0 && b > 0) x.push(p1 + Math.log(b / a));
  }
  if (x.length < Math.min(s.minHistory, 252)) return emptyAnchor("peer", `only ${x.length} completed windows with the peer group`, x.length);
  x.sort((a, b) => a - b);
  const groupMoves = sortedFinite(Array.from({ length: Math.max(0, d - h - lo + 1) }, (_, k) => { const a = pp.peerNtm[lo + k], b = pp.peerNtm[lo + k + h]; return a > 0 && b > 0 ? Math.log(b / a) : NaN; }));
  return {
    key: "peer",
    bear: pm * Math.exp(quantile(x, s.qLo)),
    mid: pm * Math.exp(quantile(x, 0.5)),
    bull: pm * Math.exp(quantile(x, s.qHi)),
    ok: true,
    n: x.length,
    note: `${nPeers} peers (${level}); peer median ${pm.toFixed(1)}×, premium now ${fin(now) ? ((Math.exp(now) - 1) * 100).toFixed(0) + "%" : "—"}; usual premium + group re-rating ${groupMoves.length ? `(group ${((Math.exp(quantile(groupMoves, s.qLo)) - 1) * 100).toFixed(0)}%…+${((Math.exp(quantile(groupMoves, s.qHi)) - 1) * 100).toFixed(0)}%)` : ""}`,
    samples: quantileSamples(x, (v) => pm * Math.exp(v)),
    extra: { peerMed: pm, premNow: fin(now) ? Math.exp(now) - 1 : NaN, premPctile: nowPctile, premLo: Math.exp(quantile(hist, s.qLo)) - 1, premHi: Math.exp(quantile(hist, s.qHi)) - 1, peers: nPeers, level },
  };
}

// ── Anchor C: growth-justified cross-section (Theil–Sen) ─────────────────────

export interface TheilSen { a: number; b: number; r2: number; resid: number[]; n: number }

/** Theil–Sen line y = a + b·x: slope = median pairwise slope, intercept =
 *  median(y − b·x). R² = 1 − SSres/SStot on that line (can be < 0). */
export function theilSen(x: number[], y: number[]): TheilSen | null {
  const pts: [number, number][] = [];
  for (let i = 0; i < x.length; i++) if (fin(x[i]) && fin(y[i])) pts.push([x[i], y[i]]);
  const n = pts.length;
  if (n < 3) return null;
  const slopes: number[] = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const dx = pts[j][0] - pts[i][0];
    if (Math.abs(dx) > 1e-12) slopes.push((pts[j][1] - pts[i][1]) / dx);
  }
  if (!slopes.length) return null;
  const b = median(slopes);
  const a = median(pts.map(([xi, yi]) => yi - b * xi));
  const resid = pts.map(([xi, yi]) => yi - (a + b * xi));
  const my = pts.reduce((acc, p) => acc + p[1], 0) / n;
  const ssTot = pts.reduce((acc, p) => acc + (p[1] - my) ** 2, 0);
  const ssRes = resid.reduce((acc, e) => acc + e * e, 0);
  return { a, b, r2: ssTot > 0 ? 1 - ssRes / ssTot : NaN, resid, n };
}

/** One name's (growth, raw multiple) on `date`, or null. */
function crossPoint(p: BBPrepared, date: string): { g: number; m: number } | null {
  const i = indexAsOf(p.input.dates, date);
  if (i < 0) return null;
  const g = p.input.growth[i], m = p.input.raw[i];
  if (!fin(g) || !fin(m) || m <= 0 || Math.abs(g) > 1) return null;
  return { g, m };
}

/** Fit groups narrowest first (subindustry → … → sector, or one custom rung). */
export type FitLadder = { level: string; group: BBPrepared[] }[];

/** Anchor C. Walks `ladder` until a rung has ≥ minFit names with growth + P/FFO
 *  ON THAT DATE (stale or growth-less names do not count — point-in-time). */
export function anchorGrowth(subject: BBPrepared, d: number, ladder: FitLadder, s: BBSettings): Anchor {
  const date = subject.input.dates[d];
  const me = crossPoint(subject, date);
  if (!me) return emptyAnchor("growth", "no FY1/FY2 FFO growth today");
  let xs: number[] = [], ys: number[] = [], level = "";
  for (const rung of ladder) {
    xs = []; ys = []; level = rung.level;
    for (const q of rung.group) {
      if (q.input.ticker === subject.input.ticker) continue;
      const pt = crossPoint(q, date);
      if (pt) { xs.push(pt.g); ys.push(Math.log(pt.m)); }
    }
    if (xs.length >= s.minFit) break;
  }
  if (xs.length < s.minFit) return emptyAnchor("growth", `only ${xs.length} peers with growth + P/FFO`, xs.length);
  const fit = theilSen(xs, ys);
  if (!fit) return emptyAnchor("growth", "fit failed (no growth dispersion)", xs.length);
  const res = [...fit.resid].sort((a, b) => a - b);
  const yhat = fit.a + fit.b * me.g;
  const ok = fin(fit.r2) && fit.r2 >= s.minR2 && fit.b > 0;
  const why = !(fit.b > 0) ? "higher growth ≠ higher multiple here" : !(fit.r2 >= s.minR2) ? "growth doesn't explain multiples here" : "";
  return {
    key: "growth",
    bear: Math.exp(yhat + quantile(res, s.qLo)),
    mid: Math.exp(yhat),
    bull: Math.exp(yhat + quantile(res, s.qHi)),
    ok,
    n: xs.length,
    note: `${xs.length} names (${level}); R² ${fin(fit.r2) ? fit.r2.toFixed(2) : "—"}, +1pt growth = ${((Math.exp(fit.b / 100) - 1) * 100).toFixed(1)}% multiple; growth ${(me.g * 100).toFixed(1)}%${why ? " — " + why : ""}`,
    extra: { a: fit.a, b: fit.b, r2: fit.r2, growth: me.g, fitted: Math.exp(yhat), level },
    samples: quantileSamples(res, (e) => Math.exp(yhat + e)),
  };
}

// ── Anchor D: rates-conditioned ──────────────────────────────────────────────

export function anchorRates(p: BBPrepared, d: number, s: BBSettings): Anchor {
  const { ntm, raw } = p.input;
  const m0 = raw[d];
  const lo = Math.max(0, d - s.lookback);
  const w = s.rateWindow;
  if (!fin(m0) || m0 <= 0) return emptyAnchor("rates", "no multiple today");
  // Weekly-sampled w-bar changes, ending at d and stepping back.
  const xs: number[] = [], ys: number[] = [];
  for (let t = d; t - w >= lo; t -= s.rateStep) {
    const r1 = p.rate[t], r0 = p.rate[t - w], m1 = ntm[t], mm0 = ntm[t - w];
    if (fin(r1) && fin(r0) && fin(m1) && fin(mm0) && m1 > 0 && mm0 > 0) { xs.push(r1 - r0); ys.push(Math.log(m1 / mm0)); }
  }
  if (xs.length < 52) return emptyAnchor("rates", `only ${xs.length} weekly samples with the 10Y`, xs.length);
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = xs[i] - mx, dy = ys[i] - my; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; }
  if (!(sxx > 0)) return emptyAnchor("rates", "the 10Y did not move", n);
  const beta = sxy / sxx; // log-multiple per 1.00 pt (100bp) of 10Y
  const resVar = Math.max(0, (syy - beta * sxy) / Math.max(1, n - 2));
  const se = Math.sqrt(resVar / sxx);
  // Overlapping windows: roughly w / step overlapping samples per independent one.
  const tStat = se > 0 ? beta / (se * Math.sqrt(w / s.rateStep)) : NaN;
  // Shock in 10Y percentage points.
  let shock: number;
  if (s.rateShock === "hist") {
    const ch: number[] = [];
    for (let t = lo + s.horizon; t <= d; t++) { const a = p.rate[t], b = p.rate[t - s.horizon]; if (fin(a) && fin(b)) ch.push(Math.abs(a - b)); }
    if (ch.length < 52) return emptyAnchor("rates", "not enough 10Y history for the shock", n);
    ch.sort((a, b) => a - b);
    shock = quantile(ch, s.qHi);
  } else {
    shock = s.rateShock / 100;
  }
  // The rest of the multiple's h-bar swing: residual e_t = Δln(ntm) − β·Δ10Y
  // over past windows. Outcomes pool the two rate scenarios (10Y ± shock) with
  // every residual, so the range is a distribution, not just the rate leg
  // (B0 calibration: the rate leg alone left 26% inside a q20–q80 band).
  const resid: number[] = [];
  for (let t = lo; t + s.horizon <= d; t++) {
    const a = ntm[t], b = ntm[t + s.horizon], ra = p.rate[t], rb = p.rate[t + s.horizon];
    if (fin(a) && fin(b) && a > 0 && b > 0 && fin(ra) && fin(rb)) resid.push(Math.log(b / a) - beta * (rb - ra));
  }
  if (resid.length < 252) return emptyAnchor("rates", `only ${resid.length} completed windows with the 10Y`, n);
  const pooled: number[] = [];
  for (const e of resid) { pooled.push(beta * shock + e, -beta * shock + e); }
  pooled.sort((a, b) => a - b);
  const ok = beta < 0;
  return {
    key: "rates",
    bear: m0 * Math.exp(quantile(pooled, s.qLo)),
    mid: m0 * Math.exp(quantile(pooled, 0.5)),
    bull: m0 * Math.exp(quantile(pooled, s.qHi)),
    ok,
    n,
    note: `+100bp 10Y = ${((Math.exp(beta) - 1) * 100).toFixed(1)}% multiple (t≈${fin(tStat) ? tStat.toFixed(1) : "—"}); shock ±${Math.round(shock * 100)}bp${ok ? "" : " — multiple rose with rates (not used)"}`,
    samples: quantileSamples(pooled, (v) => m0 * Math.exp(v)),
    extra: { beta, tStat, shockBp: shock * 100, rateUp: m0 * Math.exp(beta * shock), rateDown: m0 * Math.exp(-beta * shock) },
  };
}

// ── Blend + row ──────────────────────────────────────────────────────────────

export function blendAnchors(anchors: Anchor[], m0: number, s: BBSettings) {
  const ok = anchors.filter((a) => a.ok && fin(a.bear) && fin(a.bull) && fin(a.mid));
  if (!ok.length) return { bear: NaN, mid: NaN, bull: NaN, spread: NaN, disagree: false, nOk: 0 };
  const mids = ok.map((a) => a.mid);
  const spread = ok.length > 1 && m0 > 0 ? (Math.max(...mids) - Math.min(...mids)) / m0 : 0;
  return {
    bear: median(ok.map((a) => a.bear)),
    mid: median(mids),
    bull: median(ok.map((a) => a.bull)),
    spread,
    disagree: spread > s.disagreeAt,
    nOk: ok.length,
  };
}

/** Everything a universe run needs, prepared once (causal per-name series). */
export interface BBContext {
  s: BBSettings;
  prepared: Map<string, BBPrepared>;
  metas: Map<string, BBMeta>;
  /** Per subject: peer list + level used for anchor B, the fit group for C and the premium series. */
  peerInfo: Map<string, { peers: string[]; level: string; fitLadder: { level: string; tickers: string[] }[]; pp: PeerPremium | null }>;
}

/** `subjects`: only these names get peer info (rows); the rest serve as peers. Default: every name. */
export function buildContext(inputs: BBTickerInput[], metas: BBMeta[], rates: RateSeries | null, s: BBSettings, subjects?: string[]): BBContext {
  const prepared = new Map<string, BBPrepared>();
  for (const inp of inputs) if (inp.dates.length >= 2) prepared.set(inp.ticker, prepareTicker(inp, rates, s));
  const metaMap = new Map(metas.map((m) => [m.ticker, m]));
  const available = new Set(prepared.keys());
  const peerInfo: BBContext["peerInfo"] = new Map();
  for (const t of subjects ? subjects.filter((x) => available.has(x)) : available) {
    let peers: string[], level: string;
    const fitLadder: { level: string; tickers: string[] }[] = [];
    if (s.peerTickers && s.peerTickers.length) {
      peers = s.peerTickers.filter((x) => x !== t && available.has(x));
      level = "custom";
      fitLadder.push({ level, tickers: peers });
    } else {
      ({ peers, level } = resolvePeers(t, metaMap, available, s.peerLevel, s.minPeers));
      // Every taxonomy rung from the start level up; anchorGrowth picks the
      // narrowest with enough names carrying growth on the as-of date.
      const me = metaMap.get(t);
      for (let k = Math.max(0, PEER_GROUP_KEYS.indexOf(s.peerLevel)); me && k < PEER_GROUP_KEYS.length; k++) {
        const key = PEER_GROUP_KEYS[k], cls = me[key];
        if (!cls) continue;
        const tickers = [...available].filter((x) => x !== t && metaMap.get(x)?.[key] === cls).sort();
        if (tickers.length && (!fitLadder.length || tickers.length > fitLadder[fitLadder.length - 1].tickers.length)) fitLadder.push({ level: key, tickers });
      }
    }
    const subj = prepared.get(t)!.input;
    const pp = peers.length ? peerPremiumSeries(subj, peers.map((x) => prepared.get(x)!.input)) : null;
    peerInfo.set(t, { peers, level, fitLadder, pp });
  }
  return { s, prepared, metas: metaMap, peerInfo };
}

/** Bull / bear row for `ticker` as of `date` (default: its last bar). Null when it has no usable multiple. */
export function bullBearAt(ctx: BBContext, ticker: string, date?: string): BBRow | null {
  const p = ctx.prepared.get(ticker);
  if (!p) return null;
  const inp = p.input;
  const d = date ? indexAsOf(inp.dates, date) : inp.dates.length - 1;
  if (d < 0) return null;
  const m0 = inp.raw[d], close = inp.close[d];
  if (!fin(m0) || m0 <= 0 || !fin(close) || close <= 0) return null;
  const s = ctx.s;
  const info = ctx.peerInfo.get(ticker);
  if (!info) return null;
  const ladder: FitLadder = info.fitLadder.map((r) => ({ level: r.level, group: r.tickers.map((x) => ctx.prepared.get(x)!).filter(Boolean) }));
  const anchors: Record<AnchorKey, Anchor> = {
    own: anchorOwn(p, d, s),
    peer: anchorPeer(info.pp, inp, d, s, info.peers.length, info.level),
    growth: anchorGrowth(p, d, ladder, s),
    rates: anchorRates(p, d, s),
  };
  const b = blendAnchors(ANCHOR_KEYS.map((k) => anchors[k]), m0, s);
  const est = close / m0;
  const bear = widenBear(m0, b.bear, s.bearWiden ?? 1);
  const down = impliedMove(m0, bear), up = impliedMove(m0, b.bull);
  return {
    ticker,
    date: inp.dates[d],
    close,
    m0,
    est,
    pct: p.pct[d],
    anchors,
    bear,
    bearRaw: b.bear,
    mid: b.mid,
    bull: b.bull,
    down,
    toMid: impliedMove(m0, b.mid),
    up,
    bearPrice: bear * est,
    bullPrice: b.bull * est,
    skew: fin(up) && fin(down) ? up / Math.max(-down, SKEW_MIN_DOWN) : NaN,
    spread: b.spread,
    disagree: b.disagree,
    nOk: b.nOk,
    peers: info.peers,
    peerLevel: info.level,
  };
}

/** Rows for every prepared name (optionally as of a past date). */
export function computeBullBearRows(ctx: BBContext, date?: string): BBRow[] {
  const out: BBRow[] = [];
  for (const t of ctx.peerInfo.keys()) {
    const r = bullBearAt(ctx, t, date);
    if (r) out.push(r);
  }
  return out;
}

// ── Walk-forward calibration (plan §2.5 test 1) ──────────────────────────────

export interface CalibStat { n: number; below: number; inside: number; above: number }
export type CalibKey = AnchorKey | "blend";
export interface CalibResult {
  byKey: Record<CalibKey, CalibStat>;
  /** Rebalance dates used. */
  dates: string[];
  /** Approximate independent observations: names × span ÷ horizon. */
  indep: number;
}

const emptyStat = (): CalibStat => ({ n: 0, below: 0, inside: 0, above: 0 });

/** One point-in-time observation (validation input for the Skew ranking). */
export interface BBSample { date: string; ticker: string; skew: number; pct: number }

export interface WalkForwardResult extends CalibResult {
  /** The bear widening that would have put qLo of realised outcomes below the (raw) blended bear. */
  fittedBearWiden: number | null;
  /** Blend calibration per group (e.g. sub-industry). */
  byGroup: Record<string, CalibStat>;
  /** Every name's point-in-time Skew / percentile on every rebalance date — including the
   *  last horizon, whose outcomes are not in yet (the return test handles its own horizons). */
  samples: BBSample[];
}

/**
 * Walk forward every `every` bars of the union calendar. On each date, each
 * subject's bear / bull is recomputed from data available that day
 * (bullBearAt is point-in-time), and — when the outcome is in — scored against
 * the realised re-rate `horizon` bars later: ntm[d+h] / ntm[d] (constant
 * maturity: no roll step, no drift), each band as a ratio to that day's raw
 * multiple. Only anchors with ok=true are scored, as they would enter the blend.
 */
export function walkForward(
  ctx: BBContext,
  opts: { every?: number; warmBars?: number; groups?: Record<string, string>; onProgress?: (done: number, total: number) => void } = {},
): WalkForwardResult {
  const every = opts.every ?? 21;
  const s = ctx.s;
  const subjects = [...ctx.peerInfo.keys()];
  const cal = [...new Set(subjects.flatMap((t) => ctx.prepared.get(t)!.input.dates))].sort();
  const warm = opts.warmBars ?? s.minHistory;
  const byKey = { own: emptyStat(), peer: emptyStat(), growth: emptyStat(), rates: emptyStat(), blend: emptyStat() } as Record<CalibKey, CalibStat>;
  const byGroup: Record<string, CalibStat> = {};
  const bearPairs: [number, number][] = [];
  const samples: BBSample[] = [];
  const used: string[] = [];
  const idxs: number[] = [];
  for (let i = warm; i < cal.length; i += every) idxs.push(i);
  if (idxs.length && idxs[idxs.length - 1] !== cal.length - 1 && cal.length - 1 > warm) idxs.push(cal.length - 1);
  let done = 0, pairs = 0;
  const tally = (st: CalibStat, realised: number, lo: number, hi: number) => {
    st.n++;
    if (realised < lo) st.below++; else if (realised > hi) st.above++; else st.inside++;
  };
  for (const ci of idxs) {
    const date = cal[ci];
    let any = false;
    for (const t of subjects) {
      const p = ctx.prepared.get(t)!;
      const d = indexAsOf(p.input.dates, date, 0);
      if (d < 0) continue;
      const row = bullBearAt(ctx, t, date);
      if (!row) continue;
      samples.push({ date, ticker: t, skew: row.skew, pct: row.pct });
      if (d + s.horizon >= p.input.dates.length) continue;
      const a0 = p.input.ntm[d], a1 = p.input.ntm[d + s.horizon];
      if (!fin(a0) || !fin(a1) || a0 <= 0 || a1 <= 0) continue;
      const realised = a1 / a0;
      for (const k of ANCHOR_KEYS) {
        const a = row.anchors[k];
        if (a.ok && fin(a.bear) && fin(a.bull)) tally(byKey[k], realised, a.bear / row.m0, a.bull / row.m0);
      }
      if (fin(row.bear) && fin(row.bull)) {
        tally(byKey.blend, realised, row.bear / row.m0, row.bull / row.m0);
        if (fin(row.bearRaw)) bearPairs.push([realised, row.bearRaw / row.m0]);
        const g = opts.groups?.[t];
        if (g) tally((byGroup[g] ??= emptyStat()), realised, row.bear / row.m0, row.bull / row.m0);
      }
      any = true;
      pairs++;
    }
    if (any) used.push(date);
    opts.onProgress?.(++done, idxs.length);
  }
  return { byKey, byGroup, samples, dates: used, indep: (pairs * every) / s.horizon, fittedBearWiden: fitBearWiden(bearPairs, s.qLo) };
}

/** Calibration only (walkForward without the samples). */
export function calibrate(
  ctx: BBContext,
  opts: { every?: number; warmBars?: number; onProgress?: (done: number, total: number) => void } = {},
): CalibResult {
  const { byKey, dates, indep } = walkForward(ctx, opts);
  return { byKey, dates, indep };
}
