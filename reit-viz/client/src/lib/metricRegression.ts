// Correlation › Regression (docs/metric-regression-plan.md): "if X moves this much,
// how much does Y move?" for any two metrics, on one name or pooled over a group.
// Pure and worker-safe; lib/metricRegressionLoad builds the input.
//
// Rules that keep the number honest:
//  - Changes over calendar windows (1 / 3 / 6 / 12 months) that never overlap.
//  - Log changes (×100, so ≈ %) for prices and multiples; level changes (bp / pp / own
//    units) for yields, rates and anything that can be ≤ 0. A non-positive value has no
//    log change: that window is left out, never counted as "no move".
//  - "vs peers" = period effects (each window against the group's average that window)
//    plus name effects, so a rate move that hits every name isn't read as X's doing.
//  - Standard errors cluster by window AND by name (one shared window counts once), never
//    smaller than either alone, with a t-range on the smaller cluster count.
//  - When Y contains X (P/FFO and FFO), the arithmetic part and the rest are reported
//    apart; luck and placebo are judged on the rest, because arithmetic isn't evidence.
//  - Nothing is selected on Y: outlier, size and direction filters all read X.

export type RegUnit = "%" | "bp" | "pp" | "";
export interface RegSide {
  metric: string;
  label: string;
  /** log = 100 × Δln (reads as %); level = Δ × scale, in `unit`. */
  mode: "log" | "level";
  scale: number;
  unit: RegUnit;
  /** Updates less than about weekly: the last value inside a window counts. Otherwise
   *  the window's last month must have a month-end value. */
  sparse: boolean;
}
export interface RegName { id: string; x: (number | null)[]; y: (number | null)[] }
export interface RegData {
  /** "YYYY-MM", consecutive. Name series are one value per month on this axis. */
  months: string[];
  names: RegName[];
  /** Every name faces the same X (a macro series or another ticker). */
  sharedX: boolean;
  x: RegSide;
  y: RegSide;
  /** Y is built from X: +1 = X is on top of Y's ratio, −1 = underneath. */
  mech: { sign: 1 | -1 } | null;
}
export type RegWindow = 1 | 3 | 6 | 12;
export interface RegCfg {
  window: RegWindow;
  /** X's change leads Y's by this many windows (negative = Y first). */
  lag: number;
  peers: boolean;
  /** Share of the largest |X| moves left out (0.02 = top 2%). */
  trim: number;
  side: "all" | "up" | "down";
  /** First year counted (by the window's end), null = all. */
  fromYear: number | null;
  /** Time-shift samples for the luck odds. */
  shifts?: number;
}

export interface Fit {
  b: number; se: number; n: number; names: number; periods: number;
  /** Degrees of freedom of the t-range. */
  df: number;
  lo: number; hi: number; t: number; p: number;
  /** Share of Y's variation (after the effects) that X explains. */
  r2: number;
}
export interface SizeBucket { label: string; lo: number; hi: number; n: number; fit: Fit | null }
export interface NameSlope { id: string; n: number; b: number; se: number; t: number; shrunk: number; shrunkSe: number; weight: number }
export interface RegResult {
  total: Fit | null;
  /** Y built from X only. total.b = arithmetic.b + rest.b exactly. */
  arithmetic: Fit | null;
  rest: Fit | null;
  robust: number | null;
  up: Fit | null; down: Fit | null;
  /** Earlier and later halves, of the judged part (`rest` when Y contains X). */
  early: Fit | null; late: Fit | null; splitAt: string;
  buckets: SizeBucket[];
  timing: { lag: number; fit: Fit | null }[];
  /** Other names' X in the same window: mean slope and its spread across rotations. */
  placebo: { mean: number; sd: number; n: number } | null;
  /** Time-shifted runs whose slope was at least this strong, of those tried. */
  luck: { strong: number; samples: number } | null;
  names: NameSlope[];
  /** Across-name spread that isn't sampling noise, 0–1. */
  realSpread: number | null;
  bins: { x: number; y: number; se: number; n: number }[];
  /** |X| moves before trimming: percentiles and the cutoff used. */
  size: { p50: number; p90: number; p95: number; max: number; cutoff: number | null; dropped: number };
  obs: RegObs;
  peers: boolean;
  from: string; to: string;
}
/** Kept observations, for the typed-move fit and the chart. */
export interface RegObs { name: Int32Array; period: Int32Array; dx: Float64Array; dy: Float64Array; mech: Float64Array; nNames: number }

// ── Student t ───────────────────────────────────────────────────────────────
function logGamma(z: number): number {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let x = z, y = z, t = z + 5.5;
  t -= (x + 0.5) * Math.log(t);
  let s = 1.000000000190015;
  for (const k of c) s += k / ++y;
  return -t + Math.log((2.5066282746310005 * s) / x);
}
function betacf(a: number, b: number, x: number): number {
  let c = 1, d = 1 - ((a + b) * x) / (a + 1);
  if (Math.abs(d) < 1e-300) d = 1e-300;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((a - 1 + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < 1e-300) d = 1e-300;
    c = 1 + aa / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d; h *= d * c;
    aa = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + 1 + m2));
    d = 1 + aa * d; if (Math.abs(d) < 1e-300) d = 1e-300;
    c = 1 + aa / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-12) break;
  }
  return h;
}
/** Two-sided p of |t| with df degrees of freedom. */
export function tTwoSided(t: number, df: number): number {
  if (!Number.isFinite(t) || !(df > 0)) return NaN;
  const x = df / (df + t * t), a = df / 2, b = 0.5;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b;
}
/** |t| with two-sided tail 5%. */
export function tCrit95(df: number): number {
  if (!(df > 0)) return NaN;
  let lo = 1, hi = 800;
  for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (tTwoSided(m, df) > 0.05) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

// ── Observations ────────────────────────────────────────────────────────────
const absMonth = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1;
const ymOf = (abs: number) => `${Math.floor(abs / 12)}-${String((abs % 12) + 1).padStart(2, "0")}`;

/** Value that stands for each window, keyed by window number (floor(absolute month / w)). */
function windowValues(arr: (number | null)[], m0: number, w: number, sparse: boolean): Map<number, number> {
  const out = new Map<number, number>();
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (v == null || !Number.isFinite(v)) continue;
    const abs = m0 + i;
    if (!sparse && (abs + 1) % w !== 0) continue; // a dense series is read at the window's last month-end only
    out.set(Math.floor(abs / w), v); // sparse: the last value inside the window wins
  }
  // The window in progress at the end of the axis isn't finished.
  const end = m0 + arr.length;
  if (end % w !== 0) out.delete(Math.floor(end / w));
  return out;
}

function change(a: number | undefined, b: number | undefined, s: RegSide): number | null {
  if (a == null || b == null) return null;
  if (s.mode === "log") return a > 0 && b > 0 ? 100 * Math.log(b / a) : null;
  return (b - a) * s.scale;
}

/** The part of Y's change that is only X moving, with the rest of Y's make-up held still. */
function mechChange(dxLog: number, yPrev: number, y: RegSide, sign: 1 | -1): number {
  return y.mode === "log" ? sign * dxLog : yPrev * (Math.exp((sign * dxLog) / 100) - 1) * y.scale;
}

interface RawObs { name: number[]; period: number[]; dx: number[]; dy: number[]; mech: number[]; skipped: number }
function rawObs(d: RegData, w: number, lag: number, fromYear: number | null): RawObs {
  const o: RawObs = { name: [], period: [], dx: [], dy: [], mech: [], skipped: 0 };
  if (!d.months.length) return o;
  const m0 = absMonth(d.months[0]);
  d.names.forEach((n, i) => {
    const X = windowValues(n.x, m0, w, d.x.sparse), Y = windowValues(n.y, m0, w, d.y.sparse);
    for (const [k, y1] of Y) {
      const y0 = Y.get(k - 1);
      if (y0 == null) continue;
      if (fromYear != null && Math.floor(((k + 1) * w - 1) / 12) < fromYear) continue;
      const x0 = X.get(k - lag - 1), x1 = X.get(k - lag);
      if (x0 == null || x1 == null) continue;
      const dx = change(x0, x1, d.x), dy = change(y0, y1, d.y);
      if (dx == null || dy == null) { o.skipped++; continue; }
      let mech = 0;
      if (d.mech) {
        // Y's own window always contains X's SAME-window move, whatever the lag.
        const a = X.get(k - 1), b = X.get(k);
        if (a == null || b == null || !(a > 0) || !(b > 0)) { o.skipped++; continue; }
        mech = mechChange(100 * Math.log(b / a), y0, d.y, d.mech.sign);
      }
      o.name.push(i); o.period.push(k); o.dx.push(dx); o.dy.push(dy); o.mech.push(mech);
    }
  });
  return o;
}

const quantile = (sorted: number[], f: number) => {
  if (!sorted.length) return NaN;
  const x = (sorted.length - 1) * f, i = Math.floor(x);
  return i + 1 < sorted.length ? sorted[i] + (sorted[i + 1] - sorted[i]) * (x - i) : sorted[i];
};

function pack(o: RawObs, keep: (i: number) => boolean, nNames: number): RegObs {
  const idx: number[] = [];
  for (let i = 0; i < o.dx.length; i++) if (keep(i)) idx.push(i);
  return {
    name: Int32Array.from(idx, (i) => o.name[i]), period: Int32Array.from(idx, (i) => o.period[i]),
    dx: Float64Array.from(idx, (i) => o.dx[i]), dy: Float64Array.from(idx, (i) => o.dy[i]), mech: Float64Array.from(idx, (i) => o.mech[i]), nNames,
  };
}
function subset(o: RegObs, keep: (i: number) => boolean): RegObs {
  const idx: number[] = [];
  for (let i = 0; i < o.dx.length; i++) if (keep(i)) idx.push(i);
  return {
    name: Int32Array.from(idx, (i) => o.name[i]), period: Int32Array.from(idx, (i) => o.period[i]),
    dx: Float64Array.from(idx, (i) => o.dx[i]), dy: Float64Array.from(idx, (i) => o.dy[i]), mech: Float64Array.from(idx, (i) => o.mech[i]), nNames: o.nNames,
  };
}

// ── Fit ─────────────────────────────────────────────────────────────────────
/** Dense 0..G−1 ids of a key column, and G. */
function ids(col: Int32Array): { id: Int32Array; g: number } {
  const m = new Map<number, number>();
  const id = new Int32Array(col.length);
  for (let i = 0; i < col.length; i++) { let k = m.get(col[i]); if (k === undefined) { k = m.size; m.set(col[i], k); } id[i] = k; }
  return { id, g: m.size };
}
function demeanBy(v: Float64Array, id: Int32Array, g: number): number {
  const s = new Float64Array(g), c = new Float64Array(g);
  for (let i = 0; i < v.length; i++) { s[id[i]] += v[i]; c[id[i]]++; }
  let max = 0;
  for (let k = 0; k < g; k++) { s[k] /= c[k]; max = Math.max(max, Math.abs(s[k])); }
  for (let i = 0; i < v.length; i++) v[i] -= s[id[i]];
  return max;
}
/** Removes name means, and window means too with `peers`. Alternates until settled (unbalanced panel). */
function absorb(src: ArrayLike<number>, nm: { id: Int32Array; g: number }, pr: { id: Int32Array; g: number }, peers: boolean): Float64Array {
  const v = Float64Array.from(src as ArrayLike<number>);
  if (!peers) { demeanBy(v, nm.id, nm.g); return v; }
  let scale = 0;
  for (let i = 0; i < v.length; i++) scale = Math.max(scale, Math.abs(v[i]));
  for (let it = 0; it < 200; it++) {
    const a = demeanBy(v, pr.id, pr.g), b = demeanBy(v, nm.id, nm.g);
    if (it > 0 && Math.max(a, b) < 1e-10 * (scale || 1)) break;
  }
  return v;
}

const MIN_NAMES_CLUSTER = 10;
/** Slope of already-absorbed y on x. Two-way leave-one-out cluster variance (window + name − both), never below either alone. */
function slope(x: Float64Array, y: Float64Array, nm: { id: Int32Array; g: number }, pr: { id: Int32Array; g: number }): Fit | null {
  const n = x.length;
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxx += x[i] * x[i]; sxy += x[i] * y[i]; syy += y[i] * y[i]; }
  if (n < 8 || !(sxx > 1e-12) || pr.g < 4) return null;
  const b = sxy / sxx;
  let V: number, df: number;
  if (nm.g === 1) {
    // One name: heteroskedasticity-robust (HC3). x is already demeaned, so leverage is 1/n + x²/Sxx.
    let m = 0;
    for (let i = 0; i < n; i++) { const e = (y[i] - b * x[i]) / Math.max(1e-6, 1 - 1 / n - (x[i] * x[i]) / sxx); m += x[i] * x[i] * e * e; }
    V = m / (sxx * sxx);
    df = n - 2;
  } else {
    // Leave-one-cluster-out form (CR3): a window that carries much of X's spread, like
    // spring 2020, is judged against the line drawn without it. Plain cluster variances
    // run too small when few windows dominate.
    const meat = (id: Int32Array, g: number) => {
      const s = new Float64Array(g), h = new Float64Array(g);
      for (let i = 0; i < n; i++) { s[id[i]] += x[i] * (y[i] - b * x[i]); h[id[i]] += (x[i] * x[i]) / sxx; }
      let v = 0;
      for (let k = 0; k < g; k++) v += (s[k] / Math.max(0.02, 1 - h[k])) ** 2;
      return (v * (g - 1)) / g;
    };
    const vp = meat(pr.id, pr.g);
    if (nm.g >= MIN_NAMES_CLUSTER) {
      const vn = meat(nm.id, nm.g);
      let vw = 0;
      for (let i = 0; i < n; i++) vw += (x[i] * (y[i] - b * x[i])) ** 2;
      V = Math.max(vp + vn - vw, vp, vn) / (sxx * sxx);
      df = Math.min(pr.g, nm.g) - 1;
    } else { V = vp / (sxx * sxx); df = pr.g - 1; }
  }
  const se = Math.sqrt(V);
  // A fit with no residual (pure arithmetic) has se 0: its t is unbounded, not missing.
  const t = se > 0 ? b / se : Infinity;
  const c = tCrit95(df);
  return { b, se, n, names: nm.g, periods: pr.g, df, lo: b - c * se, hi: b + c * se, t, p: se > 0 ? tTwoSided(t, df) : 0, r2: syy > 0 ? (sxy * sxy) / (sxx * syy) : 0 };
}

export type RegPart = "total" | "rest" | "arithmetic";
function partOf(o: RegObs, part: RegPart): Float64Array {
  if (part === "total") return o.dy;
  if (part === "arithmetic") return o.mech;
  return Float64Array.from(o.dy, (v, i) => v - o.mech[i]);
}
export function fitObs(o: RegObs, peers: boolean, part: RegPart = "total"): Fit | null {
  if (o.dx.length < 8) return null;
  const nm = ids(o.name), pr = ids(o.period);
  return slope(absorb(o.dx, nm, pr, peers), absorb(partOf(o, part), nm, pr, peers), nm, pr);
}

/** Slope on past moves the size of this one (half to double), both directions. */
export function similarMoves(o: RegObs, peers: boolean, dx: number): { n: number; fit: Fit | null } {
  const a = Math.abs(dx);
  const s = subset(o, (i) => { const m = Math.abs(o.dx[i]); return m >= a / 2 && m <= a * 2; });
  return { n: s.dx.length, fit: s.dx.length >= 30 ? fitObs(s, peers) : null };
}

/** Huber slope: points far off the line count less. */
function robustSlope(x: Float64Array, y: Float64Array): number | null {
  let b = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < x.length; i++) { sxx += x[i] * x[i]; sxy += x[i] * y[i]; }
  if (!(sxx > 0)) return null;
  b = sxy / sxx;
  for (let it = 0; it < 30; it++) {
    const r = Array.from(x, (v, i) => Math.abs(y[i] - b * v)).sort((p, q) => p - q);
    const s = quantile(r, 0.5) * 1.4826 * 1.345;
    if (!(s > 0)) return b;
    let a = 0, c = 0;
    for (let i = 0; i < x.length; i++) { const e = Math.abs(y[i] - b * x[i]); const w = e <= s ? 1 : s / e; a += w * x[i] * x[i]; c += w * x[i] * y[i]; }
    const nb = c / a;
    if (Math.abs(nb - b) < 1e-7 * (1 + Math.abs(b))) return nb;
    b = nb;
  }
  return b;
}

/** Each name given another name's X in the same window. */
function placeboSlopes(o: RegObs, peers: boolean, part: RegPart): { mean: number; sd: number; n: number } | null {
  const by = new Map<number, number[]>();
  for (let i = 0; i < o.dx.length; i++) { const g = by.get(o.period[i]); if (g) g.push(i); else by.set(o.period[i], [i]); }
  const groups = [...by.values()].filter((g) => g.length >= 8);
  if (groups.length < 8) return null;
  const rows: number[] = groups.flat();
  const base = subset(o, (() => { const s = new Set(rows); return (i: number) => s.has(i); })());
  const pos = new Map<number, number[]>();
  for (let i = 0; i < base.dx.length; i++) { const g = pos.get(base.period[i]); if (g) g.push(i); else pos.set(base.period[i], [i]); }
  const nm = ids(base.name), pr = ids(base.period);
  const y = absorb(partOf(base, part), nm, pr, peers);
  const bs: number[] = [];
  for (let r = 1; r <= 20; r++) {
    const px = new Float64Array(base.dx.length);
    for (const g of pos.values()) g.forEach((i, k) => { px[i] = base.dx[g[(k + r) % g.length]]; });
    const x = absorb(px, nm, pr, peers);
    let sxx = 0, sxy = 0;
    for (let i = 0; i < x.length; i++) { sxx += x[i] * x[i]; sxy += x[i] * y[i]; }
    if (sxx > 0) bs.push(sxy / sxx);
  }
  const mean = bs.reduce((a, b) => a + b, 0) / bs.length;
  return { mean, sd: Math.sqrt(bs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, bs.length - 1)), n: bs.length };
}

/** Every name's X slid by the same number of windows, so clustering across names and time survives. */
function luckOdds(o: RegObs, peers: boolean, part: RegPart, b: number, want: number): { strong: number; samples: number } | null {
  const ks = [...new Set(o.period)].sort((a, c) => a - c);
  const P = ks.length;
  if (P < 12) return null;
  const ord = new Map(ks.map((k, i) => [k, i]));
  const at = new Map<number, number>();
  for (let i = 0; i < o.dx.length; i++) at.set(o.name[i] * 100000 + ord.get(o.period[i])!, o.dx[i]);
  const shifts: number[] = [];
  for (let s = 3; s <= P - 3; s++) shifts.push(s);
  const step = Math.max(1, Math.ceil(shifts.length / want));
  let strong = 0, n = 0;
  for (let q = 0; q < shifts.length; q += step) {
    const s = shifts[q];
    const idx: number[] = [], px: number[] = [];
    for (let i = 0; i < o.dx.length; i++) {
      const v = at.get(o.name[i] * 100000 + ((ord.get(o.period[i])! + s) % P));
      if (v !== undefined) { idx.push(i); px.push(v); }
    }
    if (idx.length < 8) continue;
    const name = Int32Array.from(idx, (i) => o.name[i]), period = Int32Array.from(idx, (i) => o.period[i]);
    const nm = ids(name), pr = ids(period);
    const full = partOf(o, part);
    const x = absorb(px, nm, pr, peers), y = absorb(idx.map((i) => full[i]), nm, pr, peers);
    let sxx = 0, sxy = 0;
    for (let i = 0; i < x.length; i++) { sxx += x[i] * x[i]; sxy += x[i] * y[i]; }
    if (!(sxx > 0)) continue;
    n++;
    if (Math.abs(sxy / sxx) >= Math.abs(b)) strong++;
  }
  return n ? { strong, samples: n } : null;
}

const MIN_NAME_OBS = 12;
/** One slope per name (vs the other names that window with `peers`), pulled toward the
 *  group average by how noisy it is (DerSimonian–Laird spread). */
function perName(o: RegObs, d: RegData, peers: boolean): { rows: NameSlope[]; real: number | null } {
  const sum = new Map<number, { x: number; y: number; n: number }>();
  if (peers) for (let i = 0; i < o.dx.length; i++) { const s = sum.get(o.period[i]) ?? { x: 0, y: 0, n: 0 }; s.x += o.dx[i]; s.y += o.dy[i]; s.n++; sum.set(o.period[i], s); }
  const own = new Map<number, { x: number[]; y: number[] }>();
  for (let i = 0; i < o.dx.length; i++) {
    let x = o.dx[i], y = o.dy[i];
    if (peers) { const s = sum.get(o.period[i])!; if (s.n < 2) continue; x -= (s.x - o.dx[i]) / (s.n - 1); y -= (s.y - o.dy[i]) / (s.n - 1); }
    const g = own.get(o.name[i]);
    if (g) { g.x.push(x); g.y.push(y); } else own.set(o.name[i], { x: [x], y: [y] });
  }
  const rows: NameSlope[] = [];
  for (const [k, g] of own) {
    if (g.x.length < MIN_NAME_OBS) continue;
    const one = { id: new Int32Array(g.x.length), g: 1 }, pr = { id: Int32Array.from(g.x, (_, i) => i), g: g.x.length };
    const f = slope(absorb(g.x, one, pr, false), absorb(g.y, one, pr, false), one, pr);
    if (f && f.se > 0) rows.push({ id: d.names[k].id, n: f.n, b: f.b, se: f.se, t: f.t, shrunk: f.b, shrunkSe: f.se, weight: 1 });
  }
  if (rows.length < 5) return { rows, real: null };
  const w = rows.map((r) => 1 / (r.se * r.se));
  const sw = w.reduce((a, b) => a + b, 0), fixed = rows.reduce((a, r, i) => a + w[i] * r.b, 0) / sw;
  const Q = rows.reduce((a, r, i) => a + w[i] * (r.b - fixed) ** 2, 0);
  const C = sw - w.reduce((a, v) => a + v * v, 0) / sw;
  const tau2 = Math.max(0, (Q - (rows.length - 1)) / C);
  const wr = rows.map((r) => 1 / (r.se * r.se + tau2));
  const mean = rows.reduce((a, r, i) => a + wr[i] * r.b, 0) / wr.reduce((a, b) => a + b, 0);
  for (const r of rows) {
    r.weight = tau2 / (tau2 + r.se * r.se);
    r.shrunk = mean + r.weight * (r.b - mean);
    r.shrunkSe = Math.sqrt((tau2 * r.se * r.se) / (tau2 + r.se * r.se) + (1 - r.weight) ** 2 / wr.reduce((a, b) => a + b, 0));
  }
  return { rows, real: Q > 0 ? Math.max(0, (Q - (rows.length - 1)) / Q) : 0 };
}

const fmtSize = (v: number) => (v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toFixed(2));

export function runRegression(d: RegData, cfg: RegCfg, onProgress?: (done: number, total: number) => void): RegResult {
  const STEPS = 6;
  const raw = rawObs(d, cfg.window, cfg.lag, cfg.fromYear);
  const mags = raw.dx.map(Math.abs).sort((a, b) => a - b);
  const cutoff = cfg.trim > 0 && mags.length ? quantile(mags, 1 - cfg.trim) : null;
  const inSize = (i: number) => cutoff == null || Math.abs(raw.dx[i]) <= cutoff;
  const inSide = (i: number) => cfg.side === "all" || (cfg.side === "up" ? raw.dx[i] > 0 : raw.dx[i] < 0);
  const both = pack(raw, inSize, d.names.length);
  const obs = cfg.side === "all" ? both : pack(raw, (i) => inSize(i) && inSide(i), d.names.length);
  // A shared X is the same for every name in a window, so window effects would remove it whole.
  const peers = cfg.peers && !d.sharedX && new Set(obs.name).size >= 3;
  const part: RegPart = d.mech ? "rest" : "total";
  const total = fitObs(obs, peers);
  onProgress?.(1, STEPS);

  const nm = ids(obs.name), pr = ids(obs.period);
  const ax = obs.dx.length >= 8 ? absorb(obs.dx, nm, pr, peers) : null;
  const ay = ax ? absorb(obs.dy, nm, pr, peers) : null;
  const robust = ax && ay ? robustSlope(ax, ay) : null;

  const ks = [...new Set(obs.period)].sort((a, b) => a - b);
  const mid = ks[Math.floor(ks.length / 2)] ?? 0;
  const bins: RegResult["bins"] = [];
  if (ax && ay) {
    const order = Array.from(ax.keys()).sort((a, b) => ax[a] - ax[b]);
    const B = Math.min(12, Math.floor(order.length / 10));
    for (let q = 0; q < B; q++) {
      const g = order.slice(Math.floor((q * order.length) / B), Math.floor(((q + 1) * order.length) / B));
      const mx = g.reduce((s, i) => s + ax[i], 0) / g.length, my = g.reduce((s, i) => s + ay[i], 0) / g.length;
      bins.push({ x: mx, y: my, n: g.length, se: Math.sqrt(g.reduce((s, i) => s + (ay[i] - my) ** 2, 0) / Math.max(1, g.length - 1) / g.length) });
    }
  }
  onProgress?.(2, STEPS);

  const nz = Array.from(obs.dx, Math.abs).filter((v) => v > 1e-9).sort((a, b) => a - b);
  const edges = nz.length ? [0, quantile(nz, 0.5), quantile(nz, 0.8), quantile(nz, 0.95), nz[nz.length - 1]] : [];
  const names = ["small half", "next 30%", "next 15%", "largest 5%"];
  const buckets: SizeBucket[] = edges.length ? names.map((label, q) => {
    const lo = edges[q], hi = edges[q + 1];
    const s = subset(obs, (i) => { const m = Math.abs(obs.dx[i]); return m > 1e-9 && (q === 0 ? m <= hi : m > lo && m <= hi); });
    return { label: `${fmtSize(lo)}–${fmtSize(hi)} (${label})`, lo, hi, n: s.dx.length, fit: s.dx.length >= 30 ? fitObs(s, peers) : null };
  }) : [];
  const timing = [-3, -2, -1, 0, 1, 2, 3].map((lag) => {
    const r = rawObs(d, cfg.window, lag, cfg.fromYear);
    return { lag, fit: fitObs(pack(r, (i) => (cutoff == null || Math.abs(r.dx[i]) <= cutoff) && (cfg.side === "all" || (cfg.side === "up" ? r.dx[i] > 0 : r.dx[i] < 0)), d.names.length), peers, part) };
  });
  onProgress?.(3, STEPS);

  const restFit = d.mech ? fitObs(obs, peers, "rest") : null;
  const judged = d.mech ? restFit : total;
  const placebo = d.sharedX ? null : placeboSlopes(obs, peers, part);
  onProgress?.(4, STEPS);
  const luck = judged ? luckOdds(obs, peers, part, judged.b, cfg.shifts ?? 120) : null;
  onProgress?.(5, STEPS);
  const per = new Set(obs.name).size > 1 ? perName(obs, d, peers) : { rows: [], real: null };
  onProgress?.(6, STEPS);

  return {
    total, arithmetic: d.mech ? fitObs(obs, peers, "arithmetic") : null, rest: restFit, robust,
    up: fitObs(subset(both, (i) => both.dx[i] > 1e-9), peers), down: fitObs(subset(both, (i) => both.dx[i] < -1e-9), peers),
    early: fitObs(subset(obs, (i) => obs.period[i] < mid), peers, part), late: fitObs(subset(obs, (i) => obs.period[i] >= mid), peers, part),
    splitAt: ks.length ? ymOf(mid * cfg.window) : "",
    buckets, timing, placebo, luck, names: per.rows, realSpread: per.real, bins,
    size: { p50: quantile(mags, 0.5), p90: quantile(mags, 0.9), p95: quantile(mags, 0.95), max: mags[mags.length - 1] ?? NaN, cutoff, dropped: raw.dx.length - both.dx.length },
    obs, peers,
    from: ks.length ? ymOf(ks[0] * cfg.window) : "", to: ks.length ? ymOf((ks[ks.length - 1] + 1) * cfg.window - 1) : "",
  };
}

// ── "If X moves this much" ───────────────────────────────────────────────────
/** A typed move (%, or the unit of a level-change metric) in the model's units. */
export function moveToModel(x: number, side: RegSide): number {
  return side.mode === "log" ? (x > -100 ? 100 * Math.log(1 + x / 100) : NaN) : x;
}
/** A model-unit move of Y as people read it (% for a log metric). */
export function modelToMove(v: number, side: RegSide): number {
  return side.mode === "log" ? 100 * (Math.exp(v / 100) - 1) : v;
}
export interface Prediction { mid: number; lo: number; hi: number }
export function predict(fit: { b: number; lo: number; hi: number }, x: number, xSide: RegSide, ySide: RegSide): Prediction | null {
  const dx = moveToModel(x, xSide);
  if (!Number.isFinite(dx)) return null;
  const a = modelToMove(fit.lo * dx, ySide), b = modelToMove(fit.hi * dx, ySide);
  return { mid: modelToMove(fit.b * dx, ySide), lo: Math.min(a, b), hi: Math.max(a, b) };
}

/** Too little to lean on? The reason, or null. */
export function thinReason(f: Fit | null): string | null {
  if (!f) return "Not enough overlapping windows to fit a line.";
  if (f.n < 30) return `Only ${f.n} observations.`;
  if (f.periods < 12) return `Only ${f.periods} separate windows.`;
  return null;
}

/** How far to trust a typed move of this size, given the moves in the data. */
export function moveWarning(x: number, xSide: RegSide, r: RegResult): string | null {
  const a = Math.abs(moveToModel(x, xSide));
  if (!Number.isFinite(a)) return "That move isn't possible.";
  if (r.size.cutoff != null && a > r.size.cutoff) return "Bigger than any move used in the fit. This is a guess beyond the data.";
  if (a > r.size.max) return "Bigger than any past move. This is a guess beyond the data.";
  if (a > r.size.p95) return "Bigger than 95% of past moves, so the answer leans on few of them.";
  return null;
}

/** The one-line judgment under the answer. */
export function regVerdict(r: RegResult): string {
  const f = r.rest ?? r.total;
  const thin = thinReason(r.total);
  if (thin) return `${thin} Too thin to rely on.`;
  const what = r.rest ? "The reaction beyond the arithmetic" : "The link";
  if (!f || !(f.p < 0.05)) return `${what} isn't distinguishable from zero here.`;
  const halves = r.early && r.late ? Math.sign(r.early.b) === Math.sign(r.late.b) : true;
  if (r.luck && r.luck.strong / r.luck.samples > 0.1) return `${what} looks real on its range, but sliding the dates did as well in ${r.luck.strong} of ${r.luck.samples} tries, so it may be luck.`;
  if (!halves) return `${what} is clear overall but changed sign between the earlier and later halves.`;
  return `${what} is clear: the likely range excludes zero${r.luck ? ` and sliding the dates matched it in ${r.luck.strong} of ${r.luck.samples} tries` : ""}.`;
}

/** The step a slope is quoted per: +1% of a % metric, +100bp of a rate, +1 of anything else. */
export function stepOf(side: RegSide): { step: number; label: string } {
  return side.unit === "%" ? { step: 1, label: "+1%" } : side.unit === "bp" ? { step: 100, label: "+100bp" } : side.unit === "pp" ? { step: 1, label: "+1pp" } : { step: 1, label: "+1 unit" };
}
