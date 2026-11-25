// The dislocation math, with no data loading, so workers can run it. Legs are
// generic: the workbook scan aligns through Maps, a group run through compact
// typed arrays (docs/group-scope-plan.md §2.6). Same arithmetic either way.
import { toWeekly } from "./groupMatrix";

export type ScanTF = "hourly" | "daily" | "weekly";
export type ScanMode = "crossTF" | "breakdown" | "spreadZ" | "recoupling" | "idio";

export interface TFScanStat {
  last: number;   // current rolling ρ
  mean: number;   // history mean of the rolling series
  sd: number;
  z: number;
  pct: number;    // percentile of last within history (0–100)
  n: number;      // rolling-series length
}

export interface DislocationRow {
  a: string;
  b: string;
  /** History mean of the DAILY rolling correlation — the pair's "normal". */
  histCorr: number;
  tf: Partial<Record<ScanTF, TFScanStat>>;
  /** Most dislocated timeframe. */
  worstTF: ScanTF;
  /** The in-line anchor timeframe used for the gap. */
  anchorTF: ScanTF;
  zGap: number;
  /** Change in the DAILY rolling ρ over the last `slopeBars` bars — negative =
   *  the correlation is curving downwards right now. */
  corrDelta: number | null;
  /** Current log-price spread z vs its own full history. */
  spreadZ: number | null;
  /** Spread mean-reversion half-life in trading days (null if not MR). */
  spreadHalfLife: number | null;
  /** Dickey-Fuller says the spread is mean-reverting (t ≤ −2.86, HL < 1y). */
  spreadMR: boolean;
  /** "Who moved": each leg's window return z-scored vs its own history. */
  legZA: number | null;
  legZB: number | null;
  kind: "decorrelated" | "hypercorrelated" | "stretched" | "recoupling";
  /** Return spread (retA − retB, cumulative log return) over the worst TF's window. */
  spreadRet: number;
  leader: string;
  laggard: string;
  suggestion: string;
  score: number;
  rank: number;
}

export interface IdioRow {
  ticker: string;
  group: string;      // subindustry
  peers: number;
  histAvgCorr: number;
  curAvgCorr: number;
  z: number;
  pct: number;
  /** Window return of the name minus the peer-group average (log, cumulative). */
  relRet: number;
  side: "LONG candidate" | "SHORT candidate";
  score: number;
  rank: number;
}

export interface DislocationScanResult {
  mode: ScanMode;
  rows: DislocationRow[];
  idioRows: IdioRow[];
  totalPairs: number;
  scannedPairs: number;
  tickers: number;
  window: number;
  durationMs: number;
  skipped: { noHourly: number; shortHistory: number };
}


// ── Small numeric helpers ────────────────────────────────────────────────────

/** Consecutive log returns keyed by the LATER bar's time. */
export function logReturnsKeyed(points: { time: string; value: number }[]): { t: string; v: number }[] {
  const out: { t: string; v: number }[] = [];
  for (let i = 1; i < points.length; i++) {
    const p0 = points[i - 1].value;
    const p1 = points[i].value;
    if (p0 > 0 && p1 > 0 && Number.isFinite(p0) && Number.isFinite(p1)) {
      out.push({ t: points[i].time, v: Math.log(p1 / p0) });
    }
  }
  return out;
}

/** O(n) rolling Pearson correlation via running sums. Returns arr aligned to
 *  index w-1..n-1 (length n-w+1). */
function rollingCorr(x: ArrayLike<number>, y: ArrayLike<number>, w: number): number[] {
  const n = Math.min(x.length, y.length);
  if (n < w) return [];
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    sx += x[i]; sy += y[i]; sxx += x[i] * x[i]; syy += y[i] * y[i]; sxy += x[i] * y[i];
    if (i >= w) {
      const j = i - w;
      sx -= x[j]; sy -= y[j]; sxx -= x[j] * x[j]; syy -= y[j] * y[j]; sxy -= x[j] * y[j];
    }
    if (i >= w - 1) {
      const cov = sxy - (sx * sy) / w;
      const vx = sxx - (sx * sx) / w;
      const vy = syy - (sy * sy) / w;
      const den = Math.sqrt(Math.max(vx, 0) * Math.max(vy, 0));
      out.push(den > 1e-12 ? Math.max(-1, Math.min(1, cov / den)) : 0);
    }
  }
  return out;
}

function statsOf(series: number[]): TFScanStat | null {
  const n = series.length;
  if (n < 30) return null;
  const last = series[n - 1];
  let s = 0;
  for (const v of series) s += v;
  const mean = s / n;
  let ss = 0;
  for (const v of series) ss += (v - mean) * (v - mean);
  const sd = Math.sqrt(ss / n);
  if (sd < 1e-9) return null;
  let below = 0;
  for (const v of series) if (v <= last) below++;
  return { last, mean, sd, z: (last - mean) / sd, pct: (below / n) * 100, n };
}

/** Align two keyed series on shared time keys. */
export function alignKeyed(
  a: { t: string; v: number }[],
  bMap: Map<string, number>
): { x: number[]; y: number[] } {
  const x: number[] = [];
  const y: number[] = [];
  for (const p of a) {
    const bv = bMap.get(p.t);
    if (bv !== undefined) { x.push(p.v); y.push(bv); }
  }
  return { x, y };
}

/** Dickey-Fuller AR(1) test on a (log-spread) series: Δr_t = φ·(r_{t−1}−μ)+ε.
 *  Returns φ's t-stat and the implied mean-reversion half-life. */
function spreadMRTest(r: number[]): { tstat: number; halfLife: number | null } {
  const n = r.length;
  if (n < 60) return { tstat: 0, halfLife: null };
  let mean = 0;
  for (const v of r) mean += v;
  mean /= n;
  let sxx = 0, sxy = 0;
  for (let i = 1; i < n; i++) {
    const x = r[i - 1] - mean;
    sxx += x * x;
    sxy += (r[i] - r[i - 1]) * x;
  }
  if (sxx < 1e-12) return { tstat: 0, halfLife: null };
  const phi = sxy / sxx;
  let rss = 0;
  for (let i = 1; i < n; i++) {
    const resid = (r[i] - r[i - 1]) - phi * (r[i - 1] - mean);
    rss += resid * resid;
  }
  const se = Math.sqrt(rss / (n - 2) / sxx);
  const tstat = se > 1e-12 ? phi / se : 0;
  const halfLife = phi < 0 && phi > -1 ? -Math.log(2) / Math.log(1 + phi) : null;
  return { tstat, halfLife };
}

/** Rolling window-sum series of daily returns → z of the LAST window vs history. */
export function legMoveStats(rets: { t: string; v: number }[], window: number): { z: number | null; lastRet: number } {
  const n = rets.length;
  if (n < window + 30) {
    let s = 0;
    for (let i = Math.max(0, n - window); i < n; i++) s += rets[i].v;
    return { z: null, lastRet: s };
  }
  const sums: number[] = [];
  let s = 0;
  for (let i = 0; i < n; i++) {
    s += rets[i].v;
    if (i >= window) s -= rets[i - window].v;
    if (i >= window - 1) sums.push(s);
  }
  const st = statsOf(sums);
  return { z: st ? st.z : null, lastRet: sums[sums.length - 1] };
}

/** The leg fields the row math reads. */
export interface ScanLeg {
  ticker: string;
  hasHourly: boolean;
  /** Current window return z vs this ticker's own history of window returns. */
  legZ: number | null;
  /** Current window cumulative log return (daily). */
  legWindowRet: number;
}

/** How one kind of leg lines up against another. */
export interface LegAligner<L> {
  rets(a: L, b: L, tf: ScanTF): { x: ArrayLike<number>; y: ArrayLike<number> };
  px(a: L, b: L): { x: ArrayLike<number>; y: ArrayLike<number> };
  /** Sum of the last k returns on one timeframe. */
  tail(a: L, tf: ScanTF, k: number): number;
}

export interface ScanParams {
  mode: ScanMode;
  window: number;
  zThreshold: number;
  anchorThreshold: number;
  minBaselineCorr: number;
  slopeBars: number;
  /** Base timeframe of breakdown / spreadZ / recoupling (frequency plan F3 low): the pair's
   *  correlation stats, Δρ slope and spread mean-reversion test on weekly bars instead of daily
   *  (slope and half-life cut-off in weeks). crossTF / idio ignore it. Absent = daily. */
  baseTf?: "daily" | "weekly";
}

export type ScanSkipped = { noHourly: number; shortHistory: number };

const TFS: ScanTF[] = ["hourly", "daily", "weekly"];
/** Every k-th aligned value counted back from the latest (oldest first). */
export function strideBack(px: { x: ArrayLike<number>; y: ArrayLike<number> }, k: number): { x: number[]; y: number[] } {
  const x: number[] = [], y: number[] = [];
  for (let i = px.x.length - 1; i >= 0; i -= k) { x.push(px.x[i]); y.push(px.y[i]); }
  return { x: x.reverse(), y: y.reverse() };
}
const fmt1 = (v: number) => (v >= 0 ? "+" : "") + v.toFixed(1);

/** One pair. Null = not flagged. */
export function scanPairRow<L extends ScanLeg>(A: L, B: L, al: LegAligner<L>, p: ScanParams, skipped: ScanSkipped): DislocationRow | null {
  const { mode, window, zThreshold, anchorThreshold, minBaselineCorr } = p;
  // Weekly base only for the single-timeframe pair modes.
  const baseTf: "daily" | "weekly" = (mode === "breakdown" || mode === "spreadZ" || mode === "recoupling") && p.baseTf === "weekly" ? "weekly" : "daily";
  const wk = baseTf === "weekly";
  const slopeBars = wk ? Math.max(1, Math.round(p.slopeBars / 5)) : p.slopeBars;
  const tfStats: Partial<Record<ScanTF, TFScanStat>> = {};
  let baseRolling: number[] | null = null;
  for (const tf of TFS) {
    if (tf === "hourly" && (mode !== "crossTF" || !A.hasHourly || !B.hasHourly)) continue;
    const { x, y } = al.rets(A, B, tf);
    if (x.length < window + 30) continue;
    const arr = rollingCorr(x, y, window);
    if (tf === baseTf) baseRolling = arr;
    const st = statsOf(arr);
    if (st) tfStats[tf] = st;
  }

  // "daily" below is the base timeframe's stats (weekly on a weekly-base run).
  const daily = tfStats[baseTf];
  if (!daily) { skipped.shortHistory++; return null; }
  const corrDelta =
    baseRolling && baseRolling.length > slopeBars
      ? Math.round((baseRolling[baseRolling.length - 1] - baseRolling[baseRolling.length - 1 - slopeBars]) * 10000) / 10000
      : null;

  // Spread analytics (direction evidence for every pair mode). Weekly base: every 5th aligned
  // daily log price back from the latest (≈ week ends), half-life cut-off 52 weeks.
  const px0 = al.px(A, B);
  const px = wk ? strideBack(px0, 5) : px0;
  let spreadStats: TFScanStat | null = null;
  let mr: { tstat: number; halfLife: number | null } = { tstat: 0, halfLife: null };
  if (px.x.length >= 60) {
    const ratio: number[] = new Array(px.x.length);
    for (let k = 0; k < px.x.length; k++) ratio[k] = px.x[k] - px.y[k];
    spreadStats = statsOf(ratio);
    mr = spreadMRTest(ratio);
  }
  const spreadMR = mr.tstat <= -2.86 && mr.halfLife != null && mr.halfLife < (wk ? 52 : 252);
  const halfLife = mr.halfLife != null ? Math.round(mr.halfLife) : null;
  const hu = wk ? "w" : "d";

  let worst: ScanTF | null = null;
  let anchor: ScanTF | null = null;
  let bestGap = 0;
  let kind: DislocationRow["kind"];

  if (mode === "breakdown") {
    if (daily.mean < minBaselineCorr) return null;
    if (daily.z > -zThreshold) return null;
    if (corrDelta != null && corrDelta > 0) return null;
    worst = baseTf; anchor = baseTf; bestGap = Math.abs(daily.z);
    kind = "decorrelated";
  } else if (mode === "spreadZ") {
    // Relationship INTACT + spread stretched + statistically mean-reverting.
    if (daily.mean < minBaselineCorr) return null;
    if (Math.abs(daily.z) > anchorThreshold) return null;
    if (!spreadStats || Math.abs(spreadStats.z) < zThreshold) return null;
    if (!spreadMR) return null;
    worst = baseTf; anchor = baseTf; bestGap = Math.abs(spreadStats.z);
    kind = "stretched";
  } else if (mode === "recoupling") {
    if (daily.mean < minBaselineCorr) return null;
    if (daily.z > -zThreshold) return null;           // still depressed…
    if (corrDelta == null || corrDelta < 0.02) return null; // …but healing
    worst = baseTf; anchor = baseTf; bestGap = Math.abs(daily.z);
    kind = "recoupling";
  } else {
    if (!tfStats.hourly && !tfStats.weekly) { skipped.noHourly++; return null; }
    if (Math.abs(daily.mean) < minBaselineCorr) return null;
    const avail = TFS.filter((tf) => tfStats[tf]);
    for (const tf of avail) {
      const zi = tfStats[tf]!.z;
      if (Math.abs(zi) < zThreshold) continue;
      for (const other of avail) {
        if (other === tf) continue;
        const zo = tfStats[other]!.z;
        if (Math.abs(zo) > anchorThreshold) continue;
        const gap = Math.abs(zi - zo);
        if (gap > bestGap) { bestGap = gap; worst = tf; anchor = other; }
      }
    }
    if (!worst || !anchor) return null;
    kind = tfStats[worst]!.z < 0 ? "decorrelated" : "hypercorrelated";
  }

  const worstStat = tfStats[worst]!;

  // Return spread over the dislocated TF's window (cumulative log return).
  const retA = al.tail(A, worst, window);
  const retB = al.tail(B, worst, window);
  const spreadRet = retA - retB;
  const leader = spreadRet >= 0 ? A.ticker : B.ticker;
  const laggard = spreadRet >= 0 ? B.ticker : A.ticker;

  // Which leg carries the story?
  const zA = A.legZ, zB = B.legZ;
  const abnormal =
    zA != null && zB != null
      ? (Math.abs(zA) >= Math.abs(zB) ? { t: A.ticker, z: zA } : { t: B.ticker, z: zB })
      : null;

  // Evidence-aware suggestion
  let suggestion: string;
  if (kind === "stretched" && spreadStats) {
    // Ratio above its mean → A rich vs B; fade toward the mean.
    const rich = spreadStats.z > 0 ? A.ticker : B.ticker;
    const cheap = spreadStats.z > 0 ? B.ticker : A.ticker;
    suggestion = `Spread ${fmt1(spreadStats.z)}σ, MR half-life ${halfLife}${hu}: LONG ${cheap} / SHORT ${rich}`;
  } else if (kind === "recoupling") {
    suggestion = spreadMR
      ? `Recoupling (Δρ +${(corrDelta ?? 0).toFixed(2)}, HL ${halfLife}${hu}): LONG ${laggard} / SHORT ${leader}`
      : `Recoupling (Δρ +${(corrDelta ?? 0).toFixed(2)}) — no spread-MR basis; size small`;
  } else if (kind === "decorrelated" && daily.mean > 0) {
    suggestion = spreadMR
      ? `Reconvergence (spread MR, HL ${halfLife}${hu}): LONG ${laggard} / SHORT ${leader}`
      : abnormal
        ? `No MR basis — story likely in ${abnormal.t} (move z ${fmt1(abnormal.z)}); investigate before fading`
        : `No MR basis — regime-break risk; investigate before fading`;
  } else if (kind === "decorrelated") {
    suggestion = "Inverse pair broke down — review by hand";
  } else {
    suggestion = daily.mean > 0
      ? "Co-movement unusually tight — crowding / regime shift watch"
      : "Inverse pair moving together — hedge breakdown watch";
  }

  const score = bestGap * (0.5 + Math.abs(daily.mean));
  return {
    a: A.ticker,
    b: B.ticker,
    histCorr: daily.mean,
    tf: tfStats,
    worstTF: worst,
    anchorTF: anchor,
    zGap: bestGap,
    corrDelta,
    spreadZ: spreadStats ? Math.round(spreadStats.z * 100) / 100 : null,
    spreadHalfLife: halfLife,
    spreadMR,
    legZA: zA,
    legZB: zB,
    kind,
    spreadRet,
    leader,
    laggard,
    suggestion,
    score,
    rank: 0,
  };
}

/** Decoupling names within one group. Peer correlations fold into a running
 *  per-member sum, so a 500-name group doesn't hold every pair's series. */
export function idioGroupRows<L extends ScanLeg>(group: string, members: L[], al: LegAligner<L>, p: ScanParams, onPair?: () => void): IdioRow[] {
  const { window, zThreshold, minBaselineCorr } = p;
  const N = members.length;
  // Position 0 = newest bar: pair series are averaged tail-aligned.
  const sums: (Float64Array | null)[] = new Array(N).fill(null);
  const count = new Int32Array(N);
  const minLen = new Int32Array(N).fill(2147483647);
  const add = (m: number, a: number[]) => {
    let s = sums[m];
    if (!s || s.length < a.length) {
      const grown = new Float64Array(a.length);
      if (s) grown.set(s);
      sums[m] = s = grown;
    }
    for (let k = 0; k < a.length; k++) s[k] += a[a.length - 1 - k];
    count[m]++;
    if (a.length < minLen[m]) minLen[m] = a.length;
  };
  for (let i = 0; i < N; i++) {
    for (let j = i + 1; j < N; j++) {
      onPair?.();
      const { x, y } = al.rets(members[i], members[j], "daily");
      if (x.length < window + 30) continue;
      const a = rollingCorr(x, y, window);
      if (a.length < 30) continue;
      add(i, a);
      add(j, a);
    }
  }
  const groupRetAvg = members.reduce((s, m) => s + m.legWindowRet, 0) / N;
  const rows: IdioRow[] = [];
  for (let i = 0; i < N; i++) {
    if (count[i] < 2) continue;
    const L = minLen[i];
    const s = sums[i]!;
    const avg: number[] = new Array(L);
    for (let k = 0; k < L; k++) avg[k] = s[L - 1 - k] / count[i];
    const st = statsOf(avg);
    if (!st) continue;
    if (st.mean < minBaselineCorr) continue;
    if (st.z > -zThreshold) continue;
    const relRet = members[i].legWindowRet - groupRetAvg;
    rows.push({
      ticker: members[i].ticker,
      group,
      peers: count[i],
      histAvgCorr: st.mean,
      curAvgCorr: st.last,
      z: st.z,
      pct: st.pct,
      relRet,
      side: relRet < 0 ? "SHORT candidate" : "LONG candidate",
      score: Math.abs(st.z) * (0.5 + st.mean) * (1 + Math.min(1, Math.abs(relRet) * 4)),
      rank: 0,
    });
  }
  return rows;
}

// ── Compact legs for group runs ──────────────────────────────────────────────
// Maps and {t, v} objects per bar cost hundreds of MB across a large group.

export interface PackedSeries {
  /** Days since epoch, ascending. Only equality and order matter. */
  t: Int32Array;
  v: Float64Array;
}

export interface PackedLeg extends ScanLeg {
  day: PackedSeries;
  week: PackedSeries;
  logPx: PackedSeries;
}

const dayNumber = (iso: string): number => Math.round(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86400000);

function pack(s: { t: string; v: number }[]): PackedSeries {
  const t = new Int32Array(s.length);
  const v = new Float64Array(s.length);
  for (let i = 0; i < s.length; i++) { t[i] = dayNumber(s[i].t); v[i] = s[i].v; }
  return { t, v };
}

/** Null when there's too little daily history to scan. */
export function packLeg(ticker: string, dates: string[], values: ArrayLike<number>, window: number): PackedLeg | null {
  if (dates.length < window + 40) return null;
  const points = dates.map((d, i) => ({ time: d, value: values[i] }));
  const daily = logReturnsKeyed(points);
  const wk = toWeekly({ label: ticker, dates, values });
  const weekly = logReturnsKeyed(wk.dates.map((d, i) => ({ time: d, value: wk.values[i] })));
  const logPx = points.filter((p) => Number.isFinite(p.value) && p.value > 0).map((p) => ({ t: p.time, v: Math.log(p.value) }));
  const lm = legMoveStats(daily, window);
  return { ticker, hasHourly: false, legZ: lm.z, legWindowRet: lm.lastRet, day: pack(daily), week: pack(weekly), logPx: pack(logPx) };
}

/** Both series ascending, so one pass matches what the keyed join finds. */
function alignPacked(a: PackedSeries, b: PackedSeries): { x: Float64Array; y: Float64Array } {
  const cap = Math.min(a.t.length, b.t.length);
  const x = new Float64Array(cap), y = new Float64Array(cap);
  let i = 0, j = 0, n = 0;
  while (i < a.t.length && j < b.t.length) {
    const d = a.t[i] - b.t[j];
    if (d === 0) { x[n] = a.v[i++]; y[n++] = b.v[j++]; }
    else if (d < 0) i++;
    else j++;
  }
  return { x: x.subarray(0, n), y: y.subarray(0, n) };
}

const packedTf = (l: PackedLeg, tf: ScanTF): PackedSeries => (tf === "weekly" ? l.week : l.day);

export const packedAligner: LegAligner<PackedLeg> = {
  rets: (a, b, tf) => alignPacked(packedTf(a, tf), packedTf(b, tf)),
  px: (a, b) => alignPacked(a.logPx, b.logPx),
  tail: (a, tf, k) => {
    const v = packedTf(a, tf).v;
    let s = 0;
    for (let m = Math.max(0, v.length - k); m < v.length; m++) s += v[m];
    return s;
  },
};
