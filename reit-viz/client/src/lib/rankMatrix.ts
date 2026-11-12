// Rank Matrix — every ranking side by side (docs/rank-matrix-plan.md). Pure.
// Each column is turned into a percentile within the scope, oriented so higher =
// more bullish; Agreement = mean of the percentiles a name has (equal weight);
// Split = its best minus its worst column.

export type RMColKey = "strength" | "earnings" | "pca" | "seasonal" | "analogs" | "signal" | "level";
export interface RMColDef { k: RMColKey; label: string; short: string; orient: string; directional: boolean; page: string }
export const RM_COLUMNS: RMColDef[] = [
  { k: "strength", label: "Technical strength", short: "Strength", orient: "stronger trend (Trend Template, RS, MA slope, timeframes up)", directional: true, page: "/trend-template" },
  { k: "earnings", label: "Earnings momentum", short: "Earnings", orient: "better latest print (reaction, surprise, drift, guidance)", directional: true, page: "/earnings-reaction" },
  { k: "pca", label: "Residual s-score", short: "Resid s", orient: "cheaper vs its PCA factors (−s)", directional: true, page: "/pca" },
  { k: "seasonal", label: "Seasonal", short: "Seasonal", orient: "better seasonal month ahead (vs peers, calendar only)", directional: true, page: "/seasonality" },
  { k: "analogs", label: "Analogs", short: "Analogs", orient: "better returns after its own past analogs (vs normal)", directional: true, page: "/analogs" },
  { k: "signal", label: "Live signal", short: "Signal", orient: "a live LONG signal with a strong walk-forward record (short signals rank low)", directional: true, page: "/universal-screener" },
  { k: "level", label: "Level proximity", short: "Level", orient: "closer to nearest support (in ATR) — not a bullish/bearish call", directional: false, page: "/levels" },
];

/** A column's raw reading for one name: the oriented value (higher = bullish) and a short text. */
export interface RMCell { v: number; text: string }
export interface RMColumn {
  k: RMColKey;
  cells: Map<string, RMCell>;
  /** The ranking's own walk-forward Validate t at its defaults (null = not run here). */
  t: number | null; tNote: string;
  missing: number; error?: string;
  /** Point-in-time month-end history: ym → name → oriented value (for Validate). */
  hist?: Map<string, Map<string, number>>;
}

export interface RMRowCell { rank: number; pct: number; v: number; text: string }
export interface RMRow {
  name: string;
  cells: Partial<Record<RMColKey, RMRowCell>>;
  have: number;
  agreement: number | null;
  split: { gap: number; best: RMColKey; worst: RMColKey } | null;
}

/** Mid-rank percentile (0 worst … 100 best) of each value; ties share. */
export function percentiles(vals: Array<{ name: string; v: number }>): Map<string, { rank: number; pct: number }> {
  const s = vals.filter((x) => Number.isFinite(x.v)).sort((a, b) => b.v - a.v);
  const out = new Map<string, { rank: number; pct: number }>();
  const n = s.length;
  for (let r = 0; r < n;) {
    let q = r; while (q + 1 < n && s[q + 1].v === s[r].v) q++;
    const mid = (r + q) / 2;
    const pct = n > 1 ? (1 - mid / (n - 1)) * 100 : 50;
    for (let z = r; z <= q; z++) out.set(s[z].name, { rank: r + 1, pct });
    r = q + 1;
  }
  return out;
}

/** Build the matrix rows. `include` = columns that count toward Agreement / Split. */
export function buildMatrix(names: string[], cols: RMColumn[], include: RMColKey[] = RM_COLUMNS.map((c) => c.k), minHave = 2): RMRow[] {
  const per = new Map<RMColKey, Map<string, { rank: number; pct: number }>>();
  for (const c of cols) per.set(c.k, percentiles([...c.cells].map(([name, x]) => ({ name, v: x.v }))));
  const inc = new Set(include);
  return names.map((name) => {
    const cells: RMRow["cells"] = {};
    for (const c of cols) {
      const p = per.get(c.k)!.get(name), x = c.cells.get(name);
      if (p && x) cells[c.k] = { ...p, v: x.v, text: x.text };
    }
    const counted = (Object.entries(cells) as Array<[RMColKey, RMRowCell]>).filter(([k]) => inc.has(k));
    let split: RMRow["split"] = null;
    if (counted.length >= 2) {
      let best = counted[0], worst = counted[0];
      for (const e of counted) { if (e[1].pct > best[1].pct) best = e; if (e[1].pct < worst[1].pct) worst = e; }
      split = { gap: best[1].pct - worst[1].pct, best: best[0], worst: worst[0] };
    }
    return {
      name, cells, have: counted.length,
      agreement: counted.length >= minHave ? counted.reduce((a, [, c]) => a + c.pct, 0) / counted.length : null,
      split,
    };
  });
}

/** Names top `band`% on one counted column and bottom `band`% on another. */
export function isSplit(r: RMRow, band = 20): boolean {
  return !!r.split && r.cells[r.split.best]!.pct >= 100 - band && r.cells[r.split.worst]!.pct <= band;
}

/** Spearman between two columns over the names both have (the agreement strip). */
export function columnCorr(a: RMColumn, b: RMColumn): { rho: number | null; n: number } {
  const pa = percentiles([...a.cells].map(([name, x]) => ({ name, v: x.v })));
  const pb = percentiles([...b.cells].map(([name, x]) => ({ name, v: x.v })));
  const both = [...pa.keys()].filter((k) => pb.has(k));
  if (both.length < 5) return { rho: null, n: both.length };
  // Re-rank within the overlap so the correlation is a true Spearman.
  const ra = percentiles(both.map((k) => ({ name: k, v: pa.get(k)!.pct }))), rb = percentiles(both.map((k) => ({ name: k, v: pb.get(k)!.pct })));
  const xs = both.map((k) => ra.get(k)!.pct), ys = both.map((k) => rb.get(k)!.pct);
  const mx = xs.reduce((s, v) => s + v, 0) / xs.length, my = ys.reduce((s, v) => s + v, 0) / ys.length;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  return { rho: sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null, n: both.length };
}
