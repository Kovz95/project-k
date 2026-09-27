// Pair Rank — pure compute kernel.
//
// Force-ranks a universe of N names from the pair charts alone: every
// unordered pair {A,B} gets a signed verdict s(A,B) ∈ [−1, +1] from a "judge"
// (what the analyst is looking for — trend, reversion, breakout, …), the
// antisymmetric N×N verdict matrix is aggregated into a 1..N order, and the
// non-transitive residual (cyclic triangles, pairs the order overrules) is
// surfaced instead of hidden. See docs/pair-rank-plan.md.
//
// Pure and dependency-free (no imports) so it runs identically in a Web
// Worker, as the page's inline fallback, and standalone under tsx for the
// golden-vector tests (scripts/test-pair-rank.ts).
//
// Invariant: every judge scores the LOG-ratio x = ln(A/B) and must satisfy
// score(−x) = −score(x) exactly ("order does not matter" — A/B and B/A are the
// same chart flipped). The matrix is additionally antisymmetric by
// construction: each unordered pair is scored once, s(j,i) = −s(i,j).

// ─── Types ──────────────────────────────────────────────────────────────────

export type JudgeFamily = "trend" | "reversion" | "breakout" | "oscillator" | "catalog";

export interface JudgeResult {
  /** Signed verdict, + = prefer the numerator leg (A over B). */
  s: number;
  /** 0..1 confidence / data sufficiency; 0 = no opinion (neutral). */
  conf: number;
  /** Short human explanation for the pair detail. */
  why: string;
}

export interface JudgeDef {
  id: string;
  label: string;
  family: JudgeFamily;
  /** One-line description shown in the judge picker. */
  describe: string;
  defaults: Record<string, number>;
  /** Which sign the judge's natural reading implies (+1 = prefers numerator when s>0). */
  score: (x: Float64Array, p: Record<string, number>) => JudgeResult;
}

/** One member of a composite judge. */
export interface JudgeSpec {
  id: string;
  params?: Record<string, number>;
  weight: number;
  /** +1 = use the judge's natural reading, −1 = flip (e.g. fade RSI instead of ride it). */
  sign: 1 | -1;
}

export type Frequency = "daily" | "weekly";

/** Log-price panel on a shared date axis. series[i][t] = ln(value) or NaN. */
export interface Panel {
  dates: string[];
  legs: string[];
  series: Float64Array[];
}

export interface ChunkPayload {
  dates: string[];
  series: Float64Array[];
  specs: JudgeSpec[];
  /** Pair index range [start, end) in canonical i<j enumeration order. */
  start: number;
  end: number;
  n: number;
  minBars: number;
  freq: Frequency;
}

export interface ChunkResult {
  start: number;
  s: Float32Array;
  conf: Float32Array;
  /** Per-judge component verdicts, row-major (pair, judge) — for the pair detail. */
  parts: Float32Array;
  whys: string[];
  /** Aligned bar count per pair (0 = insufficient). */
  bars: Int32Array;
}

/** Antisymmetric verdict matrix, row-major n×n. */
export interface VerdictMatrix {
  n: number;
  s: Float32Array;
  conf: Float32Array;
}

export type Aggregation = "mean" | "copeland" | "bt";

export interface NameStats {
  idx: number;
  score: number;
  wins: number;
  losses: number;
  neutral: number;
  /** Mean signed margin over decided pairs. */
  avgMargin: number;
  /** Share of decided pairs whose verdict sign matches the final order. */
  agreement: number;
  decided: number;
  bestPair: number | null;
  worstPair: number | null;
}

export interface Triangle {
  /** a▸b, b▸c, c▸a (indices). */
  a: number; b: number; c: number;
  sab: number; sbc: number; sca: number;
  /** min |s| — how confidently contradictory the triangle is. */
  strength: number;
}

export interface TriangleCensus {
  triples: number;
  decided: number;
  cyclic: number;
  /** 1 − cyclic/decided (Kendall's coefficient of consistency); 1 when nothing decided. */
  consistency: number;
  top: Triangle[];
}

export interface Conflict {
  /** Chart says i▸j but the order puts j above i. */
  i: number; j: number; s: number;
}

export interface Override {
  a: string; b: string;
  /** +1 = a ▸ b, −1 = b ▸ a. */
  dir: 1 | -1;
}

// ─── Small math helpers (all odd/even-symmetric as required) ────────────────

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const tanh = Math.tanh;
const sgn = (v: number) => (v > 0 ? 1 : v < 0 ? -1 : 0);
const r2 = (v: number) => Math.round(v * 100) / 100;

function mean(a: ArrayLike<number>, from = 0, to = a.length): number {
  let s = 0; let c = 0;
  for (let i = from; i < to; i++) { s += a[i]; c++; }
  return c ? s / c : NaN;
}

/** Sample std (n−1) of a[from..to). */
function std(a: ArrayLike<number>, from = 0, to = a.length): number {
  const n = to - from;
  if (n < 2) return NaN;
  const m = mean(a, from, to);
  let ss = 0;
  for (let i = from; i < to; i++) { const d = a[i] - m; ss += d * d; }
  return Math.sqrt(ss / (n - 1));
}

/** Std of first differences over the trailing `win` bars. */
function diffStd(x: Float64Array, win: number): number {
  const n = x.length;
  const from = Math.max(1, n - win);
  if (n - from < 10) return NaN;
  const d = new Float64Array(n - from);
  for (let i = from; i < n; i++) d[i - from] = x[i] - x[i - 1];
  const s = std(d);
  return s > 0 ? s : NaN;
}

function smaAt(x: Float64Array, end: number, len: number): number {
  // SMA of x[end-len .. end)
  if (end - len < 0) return NaN;
  let s = 0;
  for (let i = end - len; i < end; i++) s += x[i];
  return s / len;
}

function ema(x: Float64Array, len: number): Float64Array {
  const out = new Float64Array(x.length);
  const k = 2 / (len + 1);
  out[0] = x[0];
  for (let i = 1; i < x.length; i++) out[i] = out[i - 1] + k * (x[i] - out[i - 1]);
  return out;
}

/** Wilder RSI of the last bar; exactly 100 − RSI under x → −x. */
function rsiLast(x: Float64Array, len: number): number {
  const n = x.length;
  if (n < len + 2) return NaN;
  let g = 0; let l = 0;
  for (let i = 1; i <= len; i++) { const d = x[i] - x[i - 1]; if (d > 0) g += d; else l -= d; }
  g /= len; l /= len;
  for (let i = len + 1; i < n; i++) {
    const d = x[i] - x[i - 1];
    g = (g * (len - 1) + (d > 0 ? d : 0)) / len;
    l = (l * (len - 1) + (d < 0 ? -d : 0)) / len;
  }
  if (g + l === 0) return 50;
  return 100 * g / (g + l);
}

/** Percentile of the last value within the trailing window (ties count half). */
function pctLast(x: Float64Array, win: number): number {
  const n = x.length;
  const from = win > 0 ? Math.max(0, n - win) : 0;
  const v = x[n - 1];
  let less = 0; let eq = 0; let c = 0;
  for (let i = from; i < n - 1; i++) { c++; if (x[i] < v) less++; else if (x[i] === v) eq++; }
  if (c === 0) return NaN;
  return (less + 0.5 * eq) / c;
}

/** Rolling z of the last value over the trailing window (sample σ). */
function zLast(x: Float64Array, win: number): number {
  const n = x.length;
  const from = win > 0 ? Math.max(0, n - win) : 0;
  if (n - from < 20) return NaN;
  const m = mean(x, from, n);
  const s = std(x, from, n);
  return s > 0 ? (x[n - 1] - m) / s : NaN;
}

/** Dickey–Fuller t-stat of Δx on x_{t−1} (with intercept) over the trailing window. Even under x→−x. */
export function dfTStat(x: Float64Array, win: number): number {
  const n = x.length;
  const from = Math.max(1, n - win);
  const m = n - from;
  if (m < 40) return NaN;
  let sx = 0, sy = 0, sxy = 0, sxx = 0;
  for (let i = from; i < n; i++) { const xv = x[i - 1]; const yv = x[i] - x[i - 1]; sx += xv; sy += yv; sxy += xv * yv; sxx += xv * xv; }
  const mx = sx / m, my = sy / m;
  const sxxc = sxx - m * mx * mx;
  const sxyc = sxy - m * mx * my;
  if (sxxc <= 0) return NaN;
  const beta = sxyc / sxxc;
  const alpha = my - beta * mx;
  let sse = 0;
  for (let i = from; i < n; i++) { const e = (x[i] - x[i - 1]) - alpha - beta * x[i - 1]; sse += e * e; }
  const se = Math.sqrt(sse / (m - 2)) / Math.sqrt(sxxc);
  return se > 0 ? beta / se : NaN;
}

// ─── Judges ─────────────────────────────────────────────────────────────────

const momJudge: JudgeDef = {
  id: "mom", label: "Ratio momentum", family: "trend",
  describe: "Return of A/B over 3/6/12M in σ units — prefers the outperformer.",
  defaults: { l1: 63, l2: 126, l3: 252, k: 1.5 },
  score(x, p) {
    const n = x.length;
    const sd = diffStd(x, 252);
    if (!(sd > 0)) return { s: 0, conf: 0, why: "no σ" };
    const Ls = [p.l1, p.l2, p.l3].filter((l) => l > 0);
    const terms: number[] = []; const bits: string[] = [];
    for (const L of Ls) {
      if (n - 1 - L < 0) continue;
      const z = (x[n - 1] - x[n - 1 - L]) / (sd * Math.sqrt(L));
      terms.push(tanh(z / p.k));
      bits.push(`${Math.round(L / 21)}M ${z >= 0 ? "+" : ""}${r2(z)}σ`);
    }
    if (!terms.length) return { s: 0, conf: 0, why: "short history" };
    return { s: mean(terms), conf: terms.length / Ls.length, why: bits.join(" · ") };
  },
};

const maTrendJudge: JudgeDef = {
  id: "maTrend", label: "MA trend", family: "trend",
  describe: "A/B vs its 50/200 MAs plus 200-MA slope — prefers the leg on the right side of its trend.",
  defaults: { fast: 50, slow: 200, slopeBars: 20 },
  score(x, p) {
    const n = x.length;
    const slow = p.slow | 0, fast = p.fast | 0, sb = p.slopeBars | 0;
    if (n < slow + sb + 1) return { s: 0, conf: 0, why: "short history" };
    const sigma = std(x, n - slow, n);
    const sd = diffStd(x, 252);
    if (!(sigma > 0) || !(sd > 0)) return { s: 0, conf: 0, why: "no σ" };
    const distFast = (x[n - 1] - smaAt(x, n, fast)) / sigma;
    const distSlow = (x[n - 1] - smaAt(x, n, slow)) / sigma;
    const slope = (smaAt(x, n, slow) - smaAt(x, n - sb, slow)) / (sd * Math.sqrt(sb));
    const s = tanh((distFast + distSlow + slope) / 3);
    return { s, conf: 1, why: `vs${fast} ${r2(distFast)}σ · vs${slow} ${r2(distSlow)}σ · slope ${r2(slope)}` };
  },
};

const hhJudge: JudgeDef = {
  id: "hh", label: "Higher highs / lows", family: "trend",
  describe: "Swing structure: share of successive windows making higher highs and higher lows.",
  defaults: { win: 21, count: 6 },
  score(x, p) {
    const n = x.length; const w = p.win | 0; const k = p.count | 0;
    if (n < w * (k + 1)) return { s: 0, conf: 0, why: "short history" };
    let prevHi = -Infinity, prevLo = Infinity; let acc = 0; let c = 0; let hh = 0, hl = 0;
    for (let m = k; m >= 0; m--) {
      const end = n - m * w; const from = end - w;
      let hi = -Infinity, lo = Infinity;
      for (let i = from; i < end; i++) { if (x[i] > hi) hi = x[i]; if (x[i] < lo) lo = x[i]; }
      if (m < k) { const dh = sgn(hi - prevHi), dl = sgn(lo - prevLo); acc += dh + dl; c += 2; if (dh > 0) hh++; if (dl > 0) hl++; }
      prevHi = hi; prevLo = lo;
    }
    return { s: c ? acc / c : 0, conf: 1, why: `${hh}/${k} higher highs · ${hl}/${k} higher lows` };
  },
};

const zRevJudge: JudgeDef = {
  id: "zRev", label: "Ratio z-score (fade)", family: "reversion",
  describe: "Rolling 6M/12M + expanding z of A/B — prefers the cheap leg. Gate = Dickey–Fuller stationarity evidence.",
  defaults: { l1: 126, l2: 252, gate: 1, k: 2 },
  score(x, p) {
    const zs: number[] = []; const bits: string[] = [];
    for (const [L, lbl] of [[p.l1, `${Math.round(p.l1 / 21)}M`], [p.l2, `${Math.round(p.l2 / 21)}M`], [0, "all"]] as [number, string][]) {
      const z = zLast(x, L);
      if (Number.isFinite(z)) { zs.push(z); bits.push(`z${lbl} ${z >= 0 ? "+" : ""}${r2(z)}`); }
    }
    if (!zs.length) return { s: 0, conf: 0, why: "short history" };
    let conf = zs.length / 3;
    if (p.gate) {
      const t = dfTStat(x, 504);
      const g = Number.isFinite(t) ? clamp((-t - 1) / 2, 0, 1) : 0;
      conf *= g;
      bits.push(`DF t ${r2(t)}`);
    }
    return { s: -tanh(mean(zs) / p.k), conf, why: bits.join(" · ") };
  },
};

const pctRevJudge: JudgeDef = {
  id: "pctRev", label: "Ratio percentile (fade)", family: "reversion",
  describe: "Where A/B sits in its trailing range — prefers the cheap leg.",
  defaults: { win: 252, gate: 0 },
  score(x, p) {
    const pc = pctLast(x, p.win | 0);
    if (!Number.isFinite(pc)) return { s: 0, conf: 0, why: "short history" };
    let conf = 1;
    const bits = [`${Math.round(pc * 100)}th pct`];
    if (p.gate) {
      const t = dfTStat(x, 504);
      conf = Number.isFinite(t) ? clamp((-t - 1) / 2, 0, 1) : 0;
      bits.push(`DF t ${r2(t)}`);
    }
    return { s: -(2 * pc - 1), conf, why: bits.join(" · ") };
  },
};

const donchJudge: JudgeDef = {
  id: "donch", label: "Range breakout", family: "breakout",
  describe: "Fresh N-bar high (or low) of A/B, decayed by bars since — prefers the leg breaking out.",
  defaults: { win: 126, tau: 10 },
  score(x, p) {
    const n = x.length; const L = p.win | 0;
    if (n < L + 5) return { s: 0, conf: 0, why: "short history" };
    let hi = -Infinity, lo = Infinity, iHi = -1, iLo = -1;
    for (let i = n - L; i < n; i++) { if (x[i] >= hi) { hi = x[i]; iHi = i; } if (x[i] <= lo) { lo = x[i]; iLo = i; } }
    const sinceHi = n - 1 - iHi, sinceLo = n - 1 - iLo;
    const s = Math.exp(-sinceHi / p.tau) - Math.exp(-sinceLo / p.tau);
    return { s, conf: 1, why: `${L}-bar high ${sinceHi}b ago · low ${sinceLo}b ago` };
  },
};

const rsiJudge: JudgeDef = {
  id: "rsi", label: "Ratio RSI", family: "oscillator",
  describe: "RSI of A/B centred at 50. Sign + rides strength, sign − fades it.",
  defaults: { len: 14 },
  score(x, p) {
    const r = rsiLast(x, p.len | 0);
    if (!Number.isFinite(r)) return { s: 0, conf: 0, why: "short history" };
    return { s: (r - 50) / 50, conf: 1, why: `RSI${p.len} ${Math.round(r)}` };
  },
};

const macdJudge: JudgeDef = {
  id: "macdH", label: "Ratio MACD histogram", family: "oscillator",
  describe: "MACD(12,26,9) histogram of A/B, normalised by its own σ.",
  defaults: { fast: 12, slow: 26, sig: 9 },
  score(x, p) {
    const n = x.length;
    if (n < p.slow + p.sig + 60) return { s: 0, conf: 0, why: "short history" };
    const ef = ema(x, p.fast), es = ema(x, p.slow);
    const macd = new Float64Array(n);
    for (let i = 0; i < n; i++) macd[i] = ef[i] - es[i];
    const sig = ema(macd, p.sig);
    const hist = new Float64Array(n);
    for (let i = 0; i < n; i++) hist[i] = macd[i] - sig[i];
    const sd = std(hist, Math.max(p.slow, n - 252), n);
    if (!(sd > 0)) return { s: 0, conf: 0, why: "no σ" };
    const z = hist[n - 1] / sd;
    return { s: tanh(z), conf: 1, why: `hist ${z >= 0 ? "+" : ""}${r2(z)}σ` };
  },
};

export const JUDGES: JudgeDef[] = [momJudge, maTrendJudge, hhJudge, donchJudge, zRevJudge, pctRevJudge, rsiJudge, macdJudge];
const JUDGE_BY_ID = new Map(JUDGES.map((j) => [j.id, j]));

export function getJudge(id: string, extra?: Record<string, JudgeDef>): JudgeDef | undefined {
  return JUDGE_BY_ID.get(id) ?? extra?.[id];
}

/**
 * Composite verdict for one aligned log-ratio series. Each judge's vote is
 * weighted by spec.weight × its own confidence, so a gated judge (e.g. the
 * Dickey–Fuller-gated z-score on a non-stationary spread) fades out of the
 * composite instead of voting at full strength; composite conf is the
 * weight-averaged member confidence, which is what the page's conf floor sees.
 */
export function scoreSeries(
  x: Float64Array,
  specs: JudgeSpec[],
  extra?: Record<string, JudgeDef>,
): { s: number; conf: number; parts: number[]; why: string } {
  let num = 0, wsum = 0, csum = 0, wall = 0;
  const parts: number[] = []; const whys: string[] = [];
  for (const spec of specs) {
    const def = getJudge(spec.id, extra);
    const w = spec.weight > 0 ? spec.weight : 0;
    wall += w;
    if (!def || w === 0) { parts.push(0); continue; }
    const r = def.score(x, { ...def.defaults, ...(spec.params ?? {}) });
    const sv = spec.sign * (Number.isFinite(r.s) ? clamp(r.s, -1, 1) : 0);
    parts.push(sv);
    const cv = Number.isFinite(r.conf) ? clamp(r.conf, 0, 1) : 0;
    csum += w * cv;
    num += w * cv * sv; wsum += w * cv;
    whys.push(`${def.label}${spec.sign < 0 ? " (flipped)" : ""}${cv < 1 ? ` [conf ${Math.round(cv * 100)}%]` : ""}: ${r.why}`);
  }
  return { s: wsum > 0 ? num / wsum : 0, conf: wall > 0 ? csum / wall : 0, parts, why: whys.join("\n") };
}

// ─── Panel / alignment ──────────────────────────────────────────────────────

/** Build the shared-axis log panel from per-leg {time,value} series. */
export function buildPanel(legs: string[], closes: Map<string, { time: string; value: number }[]>): Panel {
  const dateSet = new Set<string>();
  for (const leg of legs) for (const p of closes.get(leg) ?? []) if (p.value > 0) dateSet.add(p.time);
  const dates = [...dateSet].sort();
  const idx = new Map(dates.map((d, i) => [d, i]));
  const series = legs.map((leg) => {
    const arr = new Float64Array(dates.length).fill(NaN);
    for (const p of closes.get(leg) ?? []) if (p.value > 0) { const i = idx.get(p.time); if (i !== undefined) arr[i] = Math.log(p.value); }
    return arr;
  });
  return { dates, legs, series };
}

/** Monday-start week ordinal of a YYYY-MM-DD date string. */
export function weekKey(date: string): number {
  const y = +date.slice(0, 4), m = +date.slice(5, 7), d = +date.slice(8, 10);
  const days = Math.floor(Date.UTC(y, m - 1, d) / 86400000);
  return Math.floor((days + 3) / 7);
}

/** Aligned log-ratio for one pair at the requested frequency (last obs per week). */
export function alignedLogRatio(a: Float64Array, b: Float64Array, wk: Int32Array | null): Float64Array {
  const n = a.length;
  const out: number[] = [];
  let lastWk = -1;
  for (let t = 0; t < n; t++) {
    const av = a[t], bv = b[t];
    if (!Number.isFinite(av) || !Number.isFinite(bv)) continue;
    const v = av - bv;
    if (wk) {
      const k = wk[t];
      if (k === lastWk) { out[out.length - 1] = v; continue; }
      lastWk = k;
    }
    out.push(v);
  }
  return Float64Array.from(out);
}

export function pairCount(n: number): number { return (n * (n - 1)) / 2; }

/** Canonical i<j enumeration: pair index p → [i, j]. */
export function pairAt(n: number, p: number): [number, number] {
  // Row i holds (n-1-i) pairs; walk rows.
  let i = 0; let remaining = p;
  while (remaining >= n - 1 - i) { remaining -= n - 1 - i; i++; }
  return [i, i + 1 + remaining];
}

/** Score pairs [start, end) — the worker body and the inline fallback. */
export function scorePairChunk(payload: ChunkPayload, extra?: Record<string, JudgeDef>): ChunkResult {
  const { dates, series, specs, start, end, n, minBars, freq } = payload;
  const cnt = Math.max(0, end - start);
  const s = new Float32Array(cnt), conf = new Float32Array(cnt), bars = new Int32Array(cnt);
  const parts = new Float32Array(cnt * specs.length);
  const whys: string[] = new Array(cnt).fill("");
  const wk = freq === "weekly" ? Int32Array.from(dates, weekKey) : null;
  let [i, j] = pairAt(n, start);
  for (let p = 0; p < cnt; p++) {
    const x = alignedLogRatio(series[i], series[j], wk);
    bars[p] = x.length;
    if (x.length >= minBars) {
      const r = scoreSeries(x, specs, extra);
      s[p] = r.s; conf[p] = r.conf; whys[p] = r.why;
      for (let k = 0; k < specs.length; k++) parts[p * specs.length + k] = r.parts[k];
    } else {
      whys[p] = `only ${x.length} aligned bars (min ${minBars})`;
    }
    j++;
    if (j >= n) { i++; j = i + 1; }
  }
  return { start, s, conf, parts, whys, bars };
}

/** Assemble chunk results into the antisymmetric matrix. */
export function assembleMatrix(n: number, chunks: ChunkResult[]): VerdictMatrix {
  const s = new Float32Array(n * n), conf = new Float32Array(n * n);
  for (const ch of chunks) {
    let [i, j] = pairAt(n, ch.start);
    for (let p = 0; p < ch.s.length; p++) {
      s[i * n + j] = ch.s[p]; s[j * n + i] = -ch.s[p];
      conf[i * n + j] = ch.conf[p]; conf[j * n + i] = ch.conf[p];
      j++;
      if (j >= n) { i++; j = i + 1; }
    }
  }
  return { n, s, conf };
}

/** Apply analyst overrides (a ▸ b) — returns a new matrix. */
export function applyOverrides(m: VerdictMatrix, legs: string[], overrides: Override[]): VerdictMatrix {
  if (!overrides.length) return m;
  const idx = new Map(legs.map((t, i) => [t, i]));
  const s = m.s.slice(), conf = m.conf.slice();
  for (const o of overrides) {
    const i = idx.get(o.a), j = idx.get(o.b);
    if (i === undefined || j === undefined || i === j) continue;
    const mag = Math.max(Math.abs(s[i * m.n + j]), 0.6);
    s[i * m.n + j] = o.dir * mag; s[j * m.n + i] = -o.dir * mag;
    conf[i * m.n + j] = 1; conf[j * m.n + i] = 1;
  }
  return { n: m.n, s, conf };
}

// ─── Aggregation ────────────────────────────────────────────────────────────

export function isDecided(m: VerdictMatrix, i: number, j: number, tau: number, confMin: number): boolean {
  const k = i * m.n + j;
  return m.conf[k] >= confMin && Math.abs(m.s[k]) >= tau;
}

export function aggregate(m: VerdictMatrix, method: Aggregation, tau: number, confMin: number): number[] {
  const { n, s, conf } = m;
  const score = new Array<number>(n).fill(0);
  if (method === "mean") {
    for (let i = 0; i < n; i++) {
      let num = 0, den = 0;
      for (let j = 0; j < n; j++) { if (i === j) continue; const k = i * n + j; if (conf[k] >= confMin) { num += conf[k] * s[k]; den += conf[k]; } }
      score[i] = den > 0 ? num / den : 0;
    }
    return score;
  }
  if (method === "copeland") {
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let j = 0; j < n; j++) { if (i === j) continue; if (isDecided(m, i, j, tau, confMin)) acc += sgn(s[i * n + j]); }
      score[i] = n > 1 ? acc / (n - 1) : 0;
    }
    return score;
  }
  // Bradley–Terry via MM iterations on soft win probabilities p_ij = (1+s)/2, weighted by conf.
  const pi = new Float64Array(n).fill(1);
  const w = new Float64Array(n * n), pw = new Float64Array(n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (i === j) continue;
    const k = i * n + j;
    if (conf[k] < confMin) continue;
    w[k] = conf[k];
    pw[i] += conf[k] * (1 + s[k]) / 2;
  }
  for (let it = 0; it < 200; it++) {
    let maxDelta = 0;
    const next = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let den = 0;
      for (let j = 0; j < n; j++) { if (i === j) continue; const k = i * n + j; if (w[k] > 0) den += w[k] / (pi[i] + pi[j]); }
      next[i] = den > 0 ? Math.max(pw[i] / den, 1e-6) : pi[i];
    }
    // Normalise to geometric mean 1.
    let lg = 0; for (let i = 0; i < n; i++) lg += Math.log(next[i]);
    const g = Math.exp(lg / n);
    for (let i = 0; i < n; i++) { next[i] /= g; maxDelta = Math.max(maxDelta, Math.abs(next[i] - pi[i])); pi[i] = next[i]; }
    if (maxDelta < 1e-7) break;
  }
  for (let i = 0; i < n; i++) score[i] = Math.log(pi[i]);
  return score;
}

/** Rank order (indices) by score desc; ties broken by label for determinism. */
export function orderByScore(score: number[], labels: string[]): number[] {
  return score.map((_, i) => i).sort((a, b) => (score[b] - score[a]) || labels[a].localeCompare(labels[b]));
}

export function nameStats(m: VerdictMatrix, order: number[], tau: number, confMin: number, score: number[]): NameStats[] {
  const { n, s } = m;
  const rank = new Array<number>(n); order.forEach((idx, r) => { rank[idx] = r; });
  const out: NameStats[] = [];
  for (let i = 0; i < n; i++) {
    let wins = 0, losses = 0, neutral = 0, agree = 0, decided = 0, margin = 0;
    let best: number | null = null, worst: number | null = null, bestS = -Infinity, worstS = Infinity;
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const v = s[i * n + j];
      if (!isDecided(m, i, j, tau, confMin)) { neutral++; continue; }
      decided++; margin += v;
      if (v > 0) wins++; else losses++;
      if (sgn(v) === (rank[i] < rank[j] ? 1 : -1)) agree++;
      if (v > bestS) { bestS = v; best = j; }
      if (v < worstS) { worstS = v; worst = j; }
    }
    out.push({ idx: i, score: score[i], wins, losses, neutral, avgMargin: decided ? margin / decided : 0, agreement: decided ? agree / decided : 1, decided, bestPair: best, worstPair: worst });
  }
  return out;
}

/** Cyclic-triangle census over all decided triples. */
export function triangleCensus(m: VerdictMatrix, tau: number, confMin: number, topN = 300): TriangleCensus {
  const { n, s } = m;
  let triples = 0, decided = 0, cyclic = 0;
  const top: Triangle[] = [];
  let minKept = -Infinity;
  const dec = (i: number, j: number) => isDecided(m, i, j, tau, confMin);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const dij = dec(i, j);
    for (let k = j + 1; k < n; k++) {
      triples++;
      if (!dij || !dec(j, k) || !dec(i, k)) continue;
      decided++;
      const sij = s[i * n + j], sjk = s[j * n + k], ski = s[k * n + i];
      const a = sgn(sij), b = sgn(sjk), c = sgn(ski);
      if (a === b && b === c) {
        cyclic++;
        // Orient as a▸b▸c▸a.
        const tri: Triangle = a > 0
          ? { a: i, b: j, c: k, sab: sij, sbc: sjk, sca: ski, strength: Math.min(Math.abs(sij), Math.abs(sjk), Math.abs(ski)) }
          : { a: i, b: k, c: j, sab: -ski, sbc: -sjk, sca: -sij, strength: Math.min(Math.abs(sij), Math.abs(sjk), Math.abs(ski)) };
        if (top.length < topN) { top.push(tri); if (top.length === topN) { top.sort((p, q) => q.strength - p.strength); minKept = top[top.length - 1].strength; } }
        else if (tri.strength > minKept) { top[top.length - 1] = tri; top.sort((p, q) => q.strength - p.strength); minKept = top[top.length - 1].strength; }
      }
    }
  }
  if (top.length < topN) top.sort((p, q) => q.strength - p.strength);
  return { triples, decided, cyclic, consistency: decided ? 1 - cyclic / decided : 1, top };
}

/** Decided pairs whose verdict the final order overrules, strongest first. */
export function orderConflicts(m: VerdictMatrix, order: number[], tau: number, confMin: number, cap = 500): Conflict[] {
  const { n, s } = m;
  const rank = new Array<number>(n); order.forEach((idx, r) => { rank[idx] = r; });
  const out: Conflict[] = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (!isDecided(m, i, j, tau, confMin)) continue;
    const v = s[i * n + j];
    const chartSaysIAbove = v > 0;
    const orderHasIAbove = rank[i] < rank[j];
    if (chartSaysIAbove !== orderHasIAbove) out.push(chartSaysIAbove ? { i, j, s: v } : { i: j, j: i, s: -v });
  }
  out.sort((a, b) => b.s - a.s);
  return out.slice(0, cap);
}

/** Strongest calls (i ▸ j) for hand-off, strongest first. */
export function strongestCalls(m: VerdictMatrix, tau: number, confMin: number, cap = 200): Conflict[] {
  const { n, s } = m;
  const out: Conflict[] = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (!isDecided(m, i, j, tau, confMin)) continue;
    const v = s[i * n + j];
    out.push(v > 0 ? { i, j, s: v } : { i: j, j: i, s: -v });
  }
  out.sort((a, b) => b.s - a.s);
  return out.slice(0, cap);
}

// ─── Presets ("what are you actually looking for?") ─────────────────────────

export interface JudgePreset {
  id: string;
  label: string;
  question: string;
  specs: JudgeSpec[];
  /** Suggested basis: "close" (price) or a valuation multiple. */
  basis: "close" | "multiple";
  /** Suggested neutral band / conf floor. */
  tau: number;
  confMin: number;
}

export const JUDGE_PRESETS: JudgePreset[] = [
  {
    id: "trend", label: "Ride relative strength", basis: "close", tau: 0.1, confMin: 0.5,
    question: "A/B is trending up — above rising MAs, positive 3/6/12M ratio momentum, higher highs. Prefer the outperformer.",
    specs: [
      { id: "mom", weight: 1, sign: 1 },
      { id: "maTrend", weight: 1, sign: 1 },
      { id: "hh", weight: 0.5, sign: 1 },
      { id: "donch", weight: 0.5, sign: 1 },
    ],
  },
  {
    id: "reversion", label: "Fade the extreme", basis: "close", tau: 0.1, confMin: 0.3,
    question: "A/B is stretched vs its own history — ratio z / percentile at an extreme, with a mean-reverting spread. Prefer the cheap leg.",
    specs: [
      { id: "zRev", weight: 1, sign: 1, params: { gate: 1 } },
      { id: "pctRev", weight: 1, sign: 1, params: { gate: 1 } },
      { id: "rsi", weight: 0.5, sign: -1 },
    ],
  },
  {
    id: "breakout", label: "Catch the break", basis: "close", tau: 0.1, confMin: 0.5,
    question: "A/B just cleared a 6M range high (or low) — recent, not extended. Prefer the leg breaking out.",
    specs: [
      { id: "donch", weight: 1, sign: 1, params: { win: 126, tau: 5 } },
      { id: "mom", weight: 0.5, sign: 1, params: { l1: 21, l2: 63, l3: 0 } },
      { id: "macdH", weight: 0.5, sign: 1 },
    ],
  },
  {
    id: "relval", label: "Relative value", basis: "multiple", tau: 0.1, confMin: 0.5,
    question: "A's multiple ÷ B's multiple sits low vs its own history. Prefer the cheap leg. Needs workbook valuation series (pick the multiple in Basis).",
    specs: [
      { id: "zRev", weight: 1, sign: 1, params: { gate: 0 } },
      { id: "pctRev", weight: 1, sign: 1 },
    ],
  },
];

export function getPreset(id: string): JudgePreset | undefined {
  return JUDGE_PRESETS.find((p) => p.id === id);
}

/** Stable digest of a judge configuration (FNV-1a over stable JSON). */
export function judgeHash(specs: JudgeSpec[], freq: Frequency, basis: string, minBars: number): string {
  const norm = specs.map((s) => ({ id: s.id, sign: s.sign, weight: s.weight, params: Object.entries(s.params ?? {}).sort() }));
  const str = JSON.stringify({ norm, freq, basis, minBars });
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function scopeHash(legs: string[]): string {
  const str = legs.slice().sort().join(",");
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}
