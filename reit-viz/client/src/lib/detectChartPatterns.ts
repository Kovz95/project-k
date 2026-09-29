// Chart-pattern detection engine for the Charts-tab Pattern Recognition panel.
// Pure (no React / no chart lib). Operates on OHLC bars, returns detected
// patterns with drawing geometry (index/price space) + metadata so the caller
// can render overlays and compute a "most relevant" ranking.
//
// Covered: double top/bottom, triple top/bottom, head & shoulders (+ inverse),
// ascending/descending/symmetrical triangles, rising/falling wedges, rectangle,
// cup & handle (+ inverse), bull/bear flags and pennants.
// Pattern keys match PatternsPanel's PATTERN_LIST.

export interface PatternBar {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface PatternLine {
  points: { idx: number; price: number }[];
  dashed?: boolean;
}

export interface DetectedPattern {
  key: string;            // PatternsPanel key, e.g. "double_top"
  label: string;          // human label, e.g. "Double Top"
  direction: number;      // +1 bullish, -1 bearish, 0 neutral
  confidence: number;     // 0..1 geometric-fit confidence
  startIdx: number;
  endIdx: number;
  lines: PatternLine[];   // polylines to draw (index/price space)
  markers?: { idx: number; price: number; text?: string }[];
  neckline?: number;      // trigger level (breakout/confirmation)
  target?: number;        // measured-move price target
  // filled in by rankRelevance():
  relevance?: number;
  components?: { confidence: number; recency: number; proximity: number };
}

export interface DetectOptions {
  sensitivity?: number;   // 0 (strict) .. 100 (loose)
  lookbackBars?: number;  // 0 = all history
  maxPatterns?: number;   // 0 = unlimited
  perPattern?: Record<string, boolean>;
}

const LABELS: Record<string, string> = {
  double_top: "Double Top",
  double_bottom: "Double Bottom",
  triple_top: "Triple Top",
  triple_bottom: "Triple Bottom",
  head_shoulders: "Head & Shoulders",
  inv_head_shoulders: "Inverse Head & Shoulders",
  asc_triangle: "Ascending Triangle",
  desc_triangle: "Descending Triangle",
  sym_triangle: "Symmetrical Triangle",
  rising_wedge: "Rising Wedge",
  falling_wedge: "Falling Wedge",
  rectangle: "Rectangle / Channel",
  cup_handle: "Cup & Handle",
  inv_cup_handle: "Inverse Cup & Handle",
  bull_flag: "Bull Flag",
  bear_flag: "Bear Flag",
  bull_pennant: "Bull Pennant",
  bear_pennant: "Bear Pennant",
};

/** Every key the engine can emit (single source of truth for the panels). */
export const PATTERN_KEYS: string[] = Object.keys(LABELS);
export const PATTERN_LABELS: Readonly<Record<string, string>> = LABELS;

/* ── Small math helpers ─────────────────────────────────────────────── */

function pctDiff(a: number, b: number): number {
  const m = (Math.abs(a) + Math.abs(b)) / 2;
  return m === 0 ? 0 : Math.abs(a - b) / m;
}

function linReg(pts: { x: number; y: number }[]): { slope: number; intercept: number; r2: number } {
  const n = pts.length;
  if (n < 2) return { slope: 0, intercept: pts[0]?.y ?? 0, r2: 0 };
  let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  for (const p of pts) { sx += p.x; sy += p.y; sxx += p.x * p.x; sxy += p.x * p.y; syy += p.y * p.y; }
  const denom = n * sxx - sx * sx;
  const slope = denom === 0 ? 0 : (n * sxy - sx * sy) / denom;
  const intercept = (sy - slope * sx) / n;
  const ssTot = syy - (sy * sy) / n;
  let ssRes = 0;
  for (const p of pts) { const e = p.y - (slope * p.x + intercept); ssRes += e * e; }
  const r2 = ssTot <= 0 ? 1 : Math.max(0, 1 - ssRes / ssTot);
  return { slope, intercept, r2 };
}

/** Least-squares parabola y = a·x² + b·x + c (x is centred internally for stability). */
function quadFit(pts: { x: number; y: number }[]): { a: number; b: number; c: number; r2: number; at: (x: number) => number } {
  const n = pts.length;
  if (n < 3) { const y = pts[0]?.y ?? 0; return { a: 0, b: 0, c: y, r2: 0, at: () => y }; }
  const x0 = pts.reduce((s, p) => s + p.x, 0) / n;
  let s1 = 0, s2 = 0, s3 = 0, s4 = 0, sy = 0, sxy = 0, sx2y = 0;
  for (const p of pts) {
    const x = p.x - x0, x2 = x * x;
    s1 += x; s2 += x2; s3 += x2 * x; s4 += x2 * x2; sy += p.y; sxy += x * p.y; sx2y += x2 * p.y;
  }
  // Normal equations [[s4,s3,s2],[s3,s2,s1],[s2,s1,n]]·[a,b,c] = [sx2y,sxy,sy]
  const det = s4 * (s2 * n - s1 * s1) - s3 * (s3 * n - s1 * s2) + s2 * (s3 * s1 - s2 * s2);
  if (Math.abs(det) < 1e-12) { const y = sy / n; return { a: 0, b: 0, c: y, r2: 0, at: () => y }; }
  const a = (sx2y * (s2 * n - s1 * s1) - s3 * (sxy * n - s1 * sy) + s2 * (sxy * s1 - s2 * sy)) / det;
  const b = (s4 * (sxy * n - s1 * sy) - sx2y * (s3 * n - s1 * s2) + s2 * (s3 * sy - sxy * s2)) / det;
  const c = (s4 * (s2 * sy - sxy * s1) - s3 * (s3 * sy - sxy * s2) + sx2y * (s3 * s1 - s2 * s2)) / det;
  const at = (x: number) => { const u = x - x0; return a * u * u + b * u + c; };
  const mean = sy / n;
  let ssTot = 0, ssRes = 0;
  for (const p of pts) { ssTot += (p.y - mean) ** 2; ssRes += (p.y - at(p.x)) ** 2; }
  const r2 = ssTot <= 0 ? 1 : Math.max(0, 1 - ssRes / ssTot);
  return { a, b, c, r2, at };
}

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/* ── Pivot detection ────────────────────────────────────────────────── */

interface Pivot { idx: number; price: number; kind: "H" | "L"; }

function findPivots(bars: PatternBar[], strength: number): Pivot[] {
  const n = bars.length;
  const out: Pivot[] = [];
  for (let i = strength; i < n - strength; i++) {
    const hi = bars[i].high, lo = bars[i].low;
    let isHigh = true, isLow = true;
    for (let k = 1; k <= strength; k++) {
      if (bars[i - k].high >= hi || bars[i + k].high > hi) isHigh = false;
      if (bars[i - k].low <= lo || bars[i + k].low < lo) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) out.push({ idx: i, price: hi, kind: "H" });
    if (isLow) out.push({ idx: i, price: lo, kind: "L" });
  }
  out.sort((a, b) => a.idx - b.idx);
  return out;
}

/* ── Config derived from sensitivity ────────────────────────────────── */

function tuning(sensitivity: number) {
  const s = Math.max(0, Math.min(100, sensitivity)) / 100;
  return {
    // Strict (low s) → larger pivot window (fewer, stronger pivots).
    strength: Math.round(3 + (1 - s) * 7),        // 3..10
    // Loose → wider "equal price" tolerance.
    priceTol: 0.012 + s * 0.03,                    // 1.2%..4.2%
    // Loose → lower confidence bar.
    minConf: 0.72 - s * 0.34,                      // 0.72..0.38
    // Line-fit quality bar for triangles/wedges/rectangles.
    minR2: 0.55 - s * 0.25,                        // 0.55..0.30
    // Flag pole must move ≥ poleMult · median-bar-move · √len (strict → 5σ-ish).
    poleMult: 5.5 - s * 2.5,                       // 5.5..3.0
  };
}

/* ── Reversal patterns (from a pivot sequence) ──────────────────────── */

function detectReversals(bars: PatternBar[], pivots: Pivot[], startBound: number, t: ReturnType<typeof tuning>, enabled: (k: string) => boolean): DetectedPattern[] {
  const out: DetectedPattern[] = [];
  const highs = pivots.filter((p) => p.kind === "H");
  const lows = pivots.filter((p) => p.kind === "L");

  const between = (arr: Pivot[], a: number, b: number) => arr.filter((p) => p.idx > a && p.idx < b);

  // Double / Triple tops (two/three similar highs with troughs between)
  const scanTops = (count: 2 | 3) => {
    for (let i = 0; i + count - 1 < highs.length; i++) {
      const grp = highs.slice(i, i + count);
      if (grp[0].idx < startBound) continue;
      if (grp.some((g, k) => k > 0 && pctDiff(g.price, grp[0].price) > t.priceTol)) continue;
      const troughs: Pivot[] = [];
      for (let k = 0; k < count - 1; k++) {
        const tr = between(lows, grp[k].idx, grp[k + 1].idx).sort((a, b) => a.price - b.price)[0];
        if (!tr) { troughs.length = 0; break; }
        troughs.push(tr);
      }
      if (troughs.length !== count - 1) continue;
      const peak = grp.reduce((s, g) => s + g.price, 0) / count;
      const neck = Math.max(...troughs.map((tr) => tr.price));
      const depth = (peak - neck) / peak;
      if (depth < 0.02) continue; // trough must be meaningfully below peaks
      const sym = 1 - Math.max(...grp.map((g) => pctDiff(g.price, peak))) / t.priceTol;
      const conf = Math.max(0, Math.min(1, 0.5 * sym + 0.5 * Math.min(1, depth / 0.12)));
      if (conf < t.minConf) continue;
      const key = count === 2 ? "double_top" : "triple_top";
      if (!enabled(key)) continue;
      out.push({
        key, label: LABELS[key], direction: -1, confidence: conf,
        startIdx: grp[0].idx, endIdx: grp[count - 1].idx,
        lines: [
          { points: grp.map((g) => ({ idx: g.idx, price: g.price })) },
          { points: [{ idx: grp[0].idx, price: neck }, { idx: grp[count - 1].idx, price: neck }], dashed: true },
        ],
        markers: grp.map((g, k) => ({ idx: g.idx, price: g.price, text: count === 3 ? ["1", "2", "3"][k] : undefined })),
        neckline: neck, target: neck - (peak - neck),
      });
    }
  };
  const scanBottoms = (count: 2 | 3) => {
    for (let i = 0; i + count - 1 < lows.length; i++) {
      const grp = lows.slice(i, i + count);
      if (grp[0].idx < startBound) continue;
      if (grp.some((g, k) => k > 0 && pctDiff(g.price, grp[0].price) > t.priceTol)) continue;
      const peaks: Pivot[] = [];
      for (let k = 0; k < count - 1; k++) {
        const pk = between(highs, grp[k].idx, grp[k + 1].idx).sort((a, b) => b.price - a.price)[0];
        if (!pk) { peaks.length = 0; break; }
        peaks.push(pk);
      }
      if (peaks.length !== count - 1) continue;
      const bottom = grp.reduce((s, g) => s + g.price, 0) / count;
      const neck = Math.min(...peaks.map((pk) => pk.price));
      const depth = (neck - bottom) / bottom;
      if (depth < 0.02) continue;
      const sym = 1 - Math.max(...grp.map((g) => pctDiff(g.price, bottom))) / t.priceTol;
      const conf = Math.max(0, Math.min(1, 0.5 * sym + 0.5 * Math.min(1, depth / 0.12)));
      if (conf < t.minConf) continue;
      const key = count === 2 ? "double_bottom" : "triple_bottom";
      if (!enabled(key)) continue;
      out.push({
        key, label: LABELS[key], direction: 1, confidence: conf,
        startIdx: grp[0].idx, endIdx: grp[count - 1].idx,
        lines: [
          { points: grp.map((g) => ({ idx: g.idx, price: g.price })) },
          { points: [{ idx: grp[0].idx, price: neck }, { idx: grp[count - 1].idx, price: neck }], dashed: true },
        ],
        markers: grp.map((g, k) => ({ idx: g.idx, price: g.price, text: count === 3 ? ["1", "2", "3"][k] : undefined })),
        neckline: neck, target: neck + (neck - bottom),
      });
    }
  };
  scanTops(2); scanTops(3); scanBottoms(2); scanBottoms(3);

  // Head & Shoulders: highs L < H > R, shoulders ~equal, two troughs → neckline
  const scanHS = (inverse: boolean) => {
    const piv = inverse ? lows : highs;
    const opp = inverse ? highs : lows;
    for (let i = 0; i + 2 < piv.length; i++) {
      const [a, b, c] = [piv[i], piv[i + 1], piv[i + 2]];
      if (a.idx < startBound) continue;
      const headBigger = inverse ? (b.price < a.price && b.price < c.price) : (b.price > a.price && b.price > c.price);
      if (!headBigger) continue;
      if (pctDiff(a.price, c.price) > t.priceTol * 1.6) continue; // shoulders ~equal
      const t1 = between(opp, a.idx, b.idx).sort((x, y) => inverse ? y.price - x.price : x.price - y.price)[0];
      const t2 = between(opp, b.idx, c.idx).sort((x, y) => inverse ? y.price - x.price : x.price - y.price)[0];
      if (!t1 || !t2) continue;
      const headProm = inverse
        ? (Math.min(a.price, c.price) - b.price) / b.price
        : (b.price - Math.max(a.price, c.price)) / b.price;
      if (headProm < 0.015) continue;
      const sym = 1 - pctDiff(a.price, c.price) / (t.priceTol * 1.6);
      const conf = Math.max(0, Math.min(1, 0.45 * sym + 0.55 * Math.min(1, headProm / 0.1)));
      if (conf < t.minConf) continue;
      const key = inverse ? "inv_head_shoulders" : "head_shoulders";
      if (!enabled(key)) continue;
      // Neckline through the two troughs, projected across the pattern.
      const slope = (t2.price - t1.price) / (t2.idx - t1.idx || 1);
      const neckAt = (idx: number) => t1.price + slope * (idx - t1.idx);
      out.push({
        key, label: LABELS[key], direction: inverse ? 1 : -1, confidence: conf,
        startIdx: a.idx, endIdx: c.idx,
        lines: [
          { points: [a, b, c].map((p) => ({ idx: p.idx, price: p.price })) },
          { points: [{ idx: a.idx, price: neckAt(a.idx) }, { idx: c.idx, price: neckAt(c.idx) }], dashed: true },
        ],
        markers: [
          { idx: a.idx, price: a.price, text: "S" },
          { idx: b.idx, price: b.price, text: "H" },
          { idx: c.idx, price: c.price, text: "S" },
        ],
        neckline: neckAt(c.idx),
        target: inverse ? neckAt(c.idx) + (neckAt(b.idx) - b.price) : neckAt(c.idx) - (b.price - neckAt(b.idx)),
      });
    }
  };
  scanHS(false); scanHS(true);

  return out;
}

/* ── Consolidation patterns (line fits over a recent window) ────────── */

function detectConsolidations(bars: PatternBar[], pivots: Pivot[], startBound: number, t: ReturnType<typeof tuning>, enabled: (k: string) => boolean): DetectedPattern[] {
  const out: DetectedPattern[] = [];
  const n = bars.length;
  const windows = [60, 90, 130];
  for (const W of windows) {
    const lo = Math.max(startBound, n - W);
    const hi = n - 1;
    if (hi - lo < 30) continue;
    const H = pivots.filter((p) => p.kind === "H" && p.idx >= lo && p.idx <= hi);
    const L = pivots.filter((p) => p.kind === "L" && p.idx >= lo && p.idx <= hi);
    if (H.length < 3 || L.length < 3) continue;

    const Hp = H.map((p) => ({ x: p.idx, y: p.price }));
    const Lp = L.map((p) => ({ x: p.idx, y: p.price }));
    const resFit = linReg(Hp);
    const supFit = linReg(Lp);
    const avgPrice = bars.slice(lo, hi + 1).reduce((s, b) => s + b.close, 0) / (hi - lo + 1);
    // Fit gate: r² is meaningless for a FLAT side (a flat top with 0.05% noise
    // has r² ≈ 0 although the pivots sit on a line), which made ascending /
    // descending triangles and rectangles undetectable on real prices. Accept a
    // side when its r² clears the bar OR its pivots lie within half the
    // "equal price" tolerance of the fitted line.
    const rmsPct = (fit: { slope: number; intercept: number }, pts: { x: number; y: number }[]) => {
      let ss = 0;
      for (const p of pts) { const e = p.y - (fit.slope * p.x + fit.intercept); ss += e * e; }
      return Math.sqrt(ss / pts.length) / avgPrice;
    };
    const fitOk = (fit: { slope: number; intercept: number; r2: number }, pts: { x: number; y: number }[]) =>
      fit.r2 >= t.minR2 || rmsPct(fit, pts) <= t.priceTol * 0.5;
    if (!fitOk(resFit, Hp) || !fitOk(supFit, Lp)) continue;
    const span = hi - lo;
    // slope as fractional price change across the window
    const resPct = (resFit.slope * span) / avgPrice;
    const supPct = (supFit.slope * span) / avgPrice;
    const flat = 0.03; // <3% drift over window ≈ flat

    const resAt = (x: number) => resFit.slope * x + resFit.intercept;
    const supAt = (x: number) => supFit.slope * x + supFit.intercept;
    const gapStart = resAt(lo) - supAt(lo);
    const gapEnd = resAt(hi) - supAt(hi);
    if (gapEnd <= 0) continue; // lines crossed — not a clean channel
    const converging = gapEnd < gapStart * 0.85;

    const mkLines = (): PatternLine[] => [
      { points: [{ idx: lo, price: resAt(lo) }, { idx: hi, price: resAt(hi) }] },
      { points: [{ idx: lo, price: supAt(lo) }, { idx: hi, price: supAt(hi) }] },
    ];
    // Confidence per side: r² when it is informative, else how tightly the
    // pivots hug the line relative to the tolerance (1 = on the line).
    const sideConf = (fit: { slope: number; intercept: number; r2: number }, pts: { x: number; y: number }[]) =>
      Math.max(fit.r2, 1 - rmsPct(fit, pts) / (t.priceTol * 0.5));
    const fitConf = Math.max(0, Math.min(1, (sideConf(resFit, Hp) + sideConf(supFit, Lp)) / 2));
    let key = "", direction = 0;

    if (Math.abs(resPct) < flat && supPct > flat && converging) { key = "asc_triangle"; direction = 1; }
    else if (Math.abs(supPct) < flat && resPct < -flat && converging) { key = "desc_triangle"; direction = -1; }
    else if (resPct < -flat && supPct > flat && converging) { key = "sym_triangle"; direction = 0; }
    else if (resPct > flat && supPct > flat && converging) { key = "rising_wedge"; direction = -1; }
    else if (resPct < -flat && supPct < -flat && converging) { key = "falling_wedge"; direction = 1; }
    else if (Math.abs(resPct) < flat && Math.abs(supPct) < flat) { key = "rectangle"; direction = 0; }
    else continue;

    if (!enabled(key)) continue;
    const conf = Math.max(0, Math.min(1, fitConf * (converging || key === "rectangle" ? 1 : 0.8)));
    if (conf < t.minConf) continue;

    out.push({
      key, label: LABELS[key], direction, confidence: conf,
      startIdx: lo, endIdx: hi,
      lines: mkLines(),
      neckline: direction >= 0 ? resAt(hi) : supAt(hi),
      target: undefined,
    });
    break; // one consolidation classification is enough per scan
  }
  return out;
}

/* ── Cup & handle (+ inverse) ───────────────────────────────────────── */
//
// Rims = two pivot highs (lows for the inverse) at ~equal price, 20..300 bars
// apart, with a rounded bowl between them: the bowl edge (lows / highs) must
// fit a convex parabola, the bottom must sit in the middle 60% of the span,
// and enough bars must dwell near the bottom (a V has ~30% of its bars in the
// lowest 30% of the depth, a parabola ~55%; the bar is 38%). The handle is a shallow pullback
// after the right rim (≥1.5%, ≤ half the cup depth, ≤ 20%) lasting up to
// min(60, span/2) bars; the pattern completes on the first close back through
// the rim, otherwise it ends at the last bar of the handle window (in progress).

const CUP_MIN_BARS = 20;
const CUP_MAX_BARS = 300;

function detectCups(bars: PatternBar[], pivots: Pivot[], startBound: number, t: ReturnType<typeof tuning>, enabled: (k: string) => boolean): DetectedPattern[] {
  const out: DetectedPattern[] = [];
  const n = bars.length;
  const roundBar = Math.max(0.35, t.minR2);
  for (const inverse of [false, true]) {
    const key = inverse ? "inv_cup_handle" : "cup_handle";
    if (!enabled(key)) continue;
    const sgn = inverse ? -1 : 1;                       // +1: bowl opens upward (cup)
    const edge = (i: number) => (inverse ? bars[i].high : bars[i].low);     // bowl side
    const far = (i: number) => (inverse ? bars[i].low : bars[i].high);      // rim side
    const rims = pivots.filter((p) => p.kind === (inverse ? "L" : "H"));
    // A cup whose handle is younger than the pivot strength has no confirmed
    // right-rim pivot yet. Admit "late rims": bars in the last `strength` bars
    // that are the extreme of everything from `strength` bars before them to
    // the series end, with ≥3 bars after them (the handle minimum).
    const lastRim = rims.length ? rims[rims.length - 1].idx : -1;
    for (let i = Math.max(n - t.strength, lastRim + 1, t.strength); i <= n - 4; i++) {
      let ok = true;
      for (let k = i - t.strength; k < n && ok; k++) if (k !== i && sgn * (far(k) - far(i)) >= 0) ok = false;
      if (ok) rims.push({ idx: i, price: far(i), kind: inverse ? "L" : "H" });
    }
    for (let i = 0; i < rims.length; i++) {
      const A = rims[i];
      if (A.idx < startBound) continue;
      for (let j = i + 1; j < rims.length; j++) {
        const B = rims[j];
        const span = B.idx - A.idx;
        if (span < CUP_MIN_BARS) continue;
        if (span > CUP_MAX_BARS) break;
        if (pctDiff(A.price, B.price) > t.priceTol * 1.5) continue;
        const rim = sgn > 0 ? Math.max(A.price, B.price) : Math.min(A.price, B.price);
        // Bowl bottom + interior must not poke through the rims.
        let botIdx = A.idx, bot = edge(A.idx), breach = false;
        for (let k = A.idx; k <= B.idx; k++) {
          const v = edge(k);
          if (sgn * (v - bot) < 0) { bot = v; botIdx = k; }
          if (k > A.idx && k < B.idx && sgn * (far(k) - rim) > rim * t.priceTol * 0.5) { breach = true; break; }
        }
        if (breach) continue;
        const depth = (sgn * (rim - bot)) / rim;      // fraction of rim price
        if (depth < 0.06 || depth > 0.6) continue;
        const pos = (botIdx - A.idx) / span;
        if (pos < 0.2 || pos > 0.8) continue;
        // Roundness of the bowl edge.
        const pts: { x: number; y: number }[] = [];
        for (let k = A.idx; k <= B.idx; k++) pts.push({ x: k, y: edge(k) });
        const q = quadFit(pts);
        if (sgn * q.a <= 0 || q.r2 < roundBar) continue;
        const dwell = pts.filter((p) => sgn * (p.y - bot) <= depth * rim * 0.3).length / pts.length;
        if (dwell < 0.38) continue;                   // V-shaped (≈0.30), not a cup (≈0.55)
        // Handle.
        const hMax = Math.min(60, Math.max(10, Math.round(span / 2)));
        const hEnd = Math.min(n - 1, B.idx + hMax);
        if (hEnd - B.idx < 3) continue;
        let hIdx = -1, hPrice = B.price, endIdx = hEnd;
        for (let k = B.idx + 1; k <= hEnd; k++) {
          const v = edge(k);
          if (sgn * (v - hPrice) < 0) { hPrice = v; hIdx = k; }
          if (hIdx >= 0 && k > hIdx && sgn * (bars[k].close - rim) > 0) { endIdx = k; break; }
        }
        if (hIdx < 0) continue;
        const hDepth = (sgn * (B.price - hPrice)) / B.price;
        if (hDepth < 0.015) continue;
        if (hDepth > depth * 0.5 || hDepth > 0.2) continue;
        // Confidence.
        const symScore = clamp01(1 - pctDiff(A.price, B.price) / (t.priceTol * 1.5));
        const depthScore = depth < 0.1 ? depth / 0.1 : depth <= 0.35 ? 1 : clamp01(1 - (depth - 0.35) / 0.25);
        const roundScore = clamp01(0.6 * clamp01((q.r2 - 0.4) / 0.5) + 0.4 * clamp01((dwell - 0.38) / 0.17));
        const handleScore = clamp01(1 - hDepth / (depth * 0.5));
        const conf = clamp01(0.25 * symScore + 0.3 * roundScore + 0.2 * depthScore + 0.25 * handleScore);
        if (conf < t.minConf) continue;
        // Geometry: fitted arc across the bowl, handle polyline, rim line.
        const step = Math.max(1, Math.floor(span / 24));
        const arc: { idx: number; price: number }[] = [];
        for (let k = A.idx; k < B.idx; k += step) arc.push({ idx: k, price: k === A.idx ? A.price : q.at(k) });
        arc.push({ idx: B.idx, price: B.price });
        out.push({
          key, label: LABELS[key], direction: sgn, confidence: conf,
          startIdx: A.idx, endIdx,
          lines: [
            { points: arc },
            { points: [{ idx: B.idx, price: B.price }, { idx: hIdx, price: hPrice }, { idx: endIdx, price: bars[endIdx].close }] },
            { points: [{ idx: A.idx, price: rim }, { idx: endIdx, price: rim }], dashed: true },
          ],
          markers: [
            { idx: A.idx, price: A.price, text: "L" },
            { idx: botIdx, price: bot, text: "C" },
            { idx: B.idx, price: B.price, text: "R" },
            { idx: hIdx, price: hPrice, text: "H" },
          ],
          neckline: rim,
          target: rim + sgn * depth * rim,
        });
      }
    }
  }
  return out;
}

/* ── Flags & pennants ───────────────────────────────────────────────── */
//
// Pole = a sharp, efficient thrust (net close move ≥ 55% of the summed bar
// moves, ≥ 5% and ≥ 3 median-bar-moves·√len) ending at a 3-bar local extreme.
// Flag = the following 5..40 bars, bounded by OLS lines through highs and
// lows, drifting flat-to-against the pole, retracing ≤ 62% of it, with a
// channel no wider than 60% of the pole. Parallel bounds → flag; converging
// bounds (upper falling, lower rising) → pennant. The consolidation ends at
// the last bar before a close beyond the pole tip (breakout) or at the last
// bar (in progress); the longest valid consolidation is reported.

const POLE_MIN_BARS = 4;
const POLE_MAX_BARS = 40;
const FLAG_MIN_BARS = 5;
const FLAG_MAX_BARS = 40;

function detectFlags(bars: PatternBar[], startBound: number, t: ReturnType<typeof tuning>, enabled: (k: string) => boolean): DetectedPattern[] {
  const out: DetectedPattern[] = [];
  const n = bars.length;
  if (!["bull_flag", "bear_flag", "bull_pennant", "bear_pennant"].some(enabled)) return out;
  // Prefix sums of |Δclose| for O(1) pole efficiency; median bar move for scale.
  const absMoves: number[] = [0];
  const pathSum: number[] = [0];
  for (let i = 1; i < n; i++) {
    const d = Math.abs(bars[i].close - bars[i - 1].close);
    absMoves.push(d / (bars[i - 1].close || 1));
    pathSum.push(pathSum[i - 1] + d);
  }
  const medMove = median(absMoves.slice(1)) || 0.005;

  for (const bull of [true, false]) {
    const sgn = bull ? 1 : -1;
    const flagKey = bull ? "bull_flag" : "bear_flag";
    const penKey = bull ? "bull_pennant" : "bear_pennant";
    if (!enabled(flagKey) && !enabled(penKey)) continue;
    const tip = (i: number) => (bull ? bars[i].high : bars[i].low);    // pole-end side
    const base = (i: number) => (bull ? bars[i].low : bars[i].high);   // pole-start / retrace side

    for (let pe = Math.max(startBound, POLE_MIN_BARS); pe + FLAG_MIN_BARS <= n - 1; pe++) {
      // 3-bar local extreme on the tip side.
      let isTip = true;
      for (let k = 1; k <= 3; k++) {
        if (pe - k >= 0 && sgn * (tip(pe - k) - tip(pe)) >= 0) { isTip = false; break; }
        if (pe + k < n && sgn * (tip(pe + k) - tip(pe)) > 0) { isTip = false; break; }
      }
      if (!isTip) continue;
      // Pole start: the look-back giving the biggest efficient thrust.
      let ps = -1, rise = 0, eff = 0;
      for (let k = POLE_MIN_BARS; k <= POLE_MAX_BARS && pe - k >= 0; k++) {
        const s = pe - k;
        const r = (sgn * (tip(pe) - base(s))) / (base(s) || 1);
        if (r <= rise) continue;
        const net = sgn * (bars[pe].close - bars[s].close);
        const path = pathSum[pe] - pathSum[s];
        const e = path > 0 ? net / path : 0;
        if (e < 0.55) continue;
        rise = r; ps = s; eff = e;
      }
      if (ps < 0) continue;
      const poleLen = pe - ps;
      const poleSigma = rise / (medMove * Math.sqrt(poleLen));   // thrust in "typical-move" units
      if (rise < 0.05 || poleSigma < t.poleMult) continue;
      const poleScore = clamp01((poleSigma - t.poleMult) / 4);
      const poleAbs = sgn * (tip(pe) - base(ps));

      // Consolidation: extend bar by bar, keep the longest valid window.
      type Best = { f: number; key: string; conf: number; uAt: (x: number) => number; lAt: (x: number) => number };
      let best: Best | null = null;
      const fMax = Math.min(n - 1, pe + FLAG_MAX_BARS);
      for (let f = pe + 1; f <= fMax; f++) {
        if (sgn * (bars[f].close - tip(pe)) > tip(pe) * t.priceTol * 0.5) break;   // broke out → window ended
        const retr = (sgn * (tip(pe) - base(f))) / poleAbs;
        if (retr > 0.62) break;                                                    // gave back too much → failed
        if (f - pe < FLAG_MIN_BARS) continue;
        // Bound lines run through the swing envelope (bars whose high / low
        // is a local extreme inside the window, window edges included), not
        // through every bar — a zigzag's own amplitude is the channel, not
        // noise around it. A one-way run has a single extreme per side and
        // is rejected: a flag needs at least one internal swing.
        const hp: { x: number; y: number }[] = [], lp: { x: number; y: number }[] = [];
        for (let k = pe; k <= f; k++) {
          const hiL = k === pe || bars[k].high >= bars[k - 1].high, hiR = k === f || bars[k].high >= bars[k + 1].high;
          const loL = k === pe || bars[k].low <= bars[k - 1].low, loR = k === f || bars[k].low <= bars[k + 1].low;
          if (hiL && hiR) hp.push({ x: k, y: bars[k].high });
          if (loL && loR) lp.push({ x: k, y: bars[k].low });
        }
        if (hp.length < 2 || lp.length < 2) continue;
        const uf = linReg(hp), lf = linReg(lp);
        const uAt = (x: number) => uf.slope * x + uf.intercept;
        const lAt = (x: number) => lf.slope * x + lf.intercept;
        const g0 = uAt(pe) - lAt(pe), g1 = uAt(f) - lAt(f);
        if (g0 <= 0 || g1 <= 0) continue;
        const span = f - pe;
        // Mid-channel drift as a fraction of the pole: continuation ≤ 5% of
        // the pole, counter-trend ≤ 50% (a deeper give-back is not a flag).
        const drift = (sgn * ((uf.slope + lf.slope) / 2) * span) / poleAbs;
        if (drift > 0.05 || drift < -0.5) continue;
        const width = Math.max(g0, g1) / poleAbs;
        if (width > 0.6) continue;
        let ssU = 0, ssL = 0;
        for (const p of hp) ssU += (p.y - uAt(p.x)) ** 2;
        for (const p of lp) ssL += (p.y - lAt(p.x)) ** 2;
        const tight = clamp01(1 - (Math.sqrt(ssU / hp.length) + Math.sqrt(ssL / lp.length)) / (2 * Math.max(g0, g1)));
        if (tight < 0.5) continue;
        // The lines must actually bound the window: ≥90% of closes inside.
        let inside = 0;
        for (let k = pe; k <= f; k++) { const c = bars[k].close; if (c <= uAt(k) + g0 * 0.1 && c >= lAt(k) - g0 * 0.1) inside++; }
        if (inside / (span + 1) < 0.9) continue;
        const ratio = g1 / g0;
        let key: string;
        if (ratio < 0.7 && uf.slope < 0 && lf.slope > 0) key = penKey;
        else if (ratio >= 0.7 && ratio <= 1.4) key = flagKey;
        else continue;
        if (!enabled(key)) continue;
        const conf = clamp01(
          0.25 * clamp01((eff - 0.55) / 0.4) +
          0.15 * poleScore +
          0.2 * clamp01(1 - retr / 0.62) +
          0.25 * tight +
          0.15 * clamp01(1 - Math.abs(drift) / 0.5)
        );
        best = { f, key, conf, uAt, lAt };
      }
      if (!best || best.conf < t.minConf) continue;
      const neck = bull ? best.uAt(best.f) : best.lAt(best.f);
      out.push({
        key: best.key, label: LABELS[best.key], direction: sgn, confidence: best.conf,
        startIdx: ps, endIdx: best.f,
        lines: [
          { points: [{ idx: ps, price: base(ps) }, { idx: pe, price: tip(pe) }] },
          { points: [{ idx: pe, price: best.uAt(pe) }, { idx: best.f, price: best.uAt(best.f) }] },
          { points: [{ idx: pe, price: best.lAt(pe) }, { idx: best.f, price: best.lAt(best.f) }] },
        ],
        markers: [
          { idx: ps, price: base(ps), text: "P" },
          { idx: pe, price: tip(pe) },
        ],
        neckline: neck,
        target: neck + sgn * poleAbs,
      });
    }
  }
  return out;
}

/* ── De-dup + limit ─────────────────────────────────────────────────── */

// Flags and pennants of one direction compete for the same pole → one family.
const FAMILY: Record<string, string> = {
  bull_flag: "bull_fp", bull_pennant: "bull_fp",
  bear_flag: "bear_fp", bear_pennant: "bear_fp",
};
const family = (key: string) => FAMILY[key] ?? key;

function dedupe(patterns: DetectedPattern[]): DetectedPattern[] {
  const kept: DetectedPattern[] = [];
  for (const p of patterns.sort((a, b) => b.confidence - a.confidence)) {
    const overlap = kept.some((k) => family(k.key) === family(p.key) && !(p.endIdx < k.startIdx || p.startIdx > k.endIdx));
    if (!overlap) kept.push(p);
  }
  return kept;
}

/* ── Public API ─────────────────────────────────────────────────────── */

export function detectChartPatterns(bars: PatternBar[], opts: DetectOptions = {}): DetectedPattern[] {
  const n = bars.length;
  if (n < 40) return [];
  const t = tuning(opts.sensitivity ?? 60);
  const startBound = opts.lookbackBars && opts.lookbackBars > 0 ? Math.max(0, n - opts.lookbackBars) : 0;
  const enabled = (k: string) => !opts.perPattern || opts.perPattern[k] !== false;

  const pivots = findPivots(bars, t.strength);
  let found = [
    ...detectReversals(bars, pivots, startBound, t, enabled),
    ...detectConsolidations(bars, pivots, startBound, t, enabled),
    ...detectCups(bars, pivots, startBound, t, enabled),
    ...detectFlags(bars, startBound, t, enabled),
  ];
  found = dedupe(found);
  found.sort((a, b) => b.endIdx - a.endIdx || b.confidence - a.confidence);
  const max = opts.maxPatterns && opts.maxPatterns > 0 ? opts.maxPatterns : found.length;
  return found.slice(0, max);
}

/** Score patterns by confidence + recency + proximity to their trigger price. */
export function rankRelevance(patterns: DetectedPattern[], bars: PatternBar[], lookback: number): DetectedPattern[] {
  const n = bars.length;
  const price = bars[n - 1]?.close ?? 0;
  const win = lookback > 0 ? lookback : n;
  for (const p of patterns) {
    const recency = Math.max(0, Math.min(1, 1 - (n - 1 - p.endIdx) / Math.max(1, win)));
    const trigger = p.neckline ?? p.target ?? price;
    const proximity = price > 0 ? Math.max(0, 1 - Math.min(1, Math.abs(price - trigger) / (price * 0.06))) : 0;
    const relevance = 0.45 * p.confidence + 0.3 * recency + 0.25 * proximity;
    p.components = { confidence: p.confidence, recency, proximity };
    p.relevance = relevance;
  }
  return [...patterns].sort((a, b) => (b.relevance ?? 0) - (a.relevance ?? 0));
}
