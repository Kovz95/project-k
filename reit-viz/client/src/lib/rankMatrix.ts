// Rank Matrix — every ranking side by side (docs/rank-matrix-plan.md). Pure.
// Each column is turned into a percentile within the scope, oriented so higher =
// more bullish; Agreement = mean of the percentiles a name has (equal weight);
// Split = its best minus its worst column.

export type RMColKey = "strength" | "earnings" | "pca" | "seasonal" | "analogs" | "signal" | "level" | "regime" | "harsi";
/** `head` = plain-English column header (display only, docs/plain-english-headers-plan.md §A3).
 *  ⚠ `short` is written as CELL VALUES in the CSV (split_best / split_worst): never rename it. */
export interface RMColDef { k: RMColKey; label: string; short: string; head: string; orient: string; directional: boolean; page: string }
export const RM_COLUMNS: RMColDef[] = [
  { k: "strength", label: "Technical strength", short: "Strength", head: "Tech strength", orient: "stronger trend (Trend Template, RS, MA slope, timeframes up)", directional: true, page: "/trend-template" },
  { k: "earnings", label: "Earnings momentum", short: "Earnings", head: "Earnings momentum", orient: "better latest print (reaction, surprise, drift, guidance)", directional: true, page: "/earnings-reaction" },
  { k: "pca", label: "Residual s-score", short: "Resid s", head: "PCA cheapness", orient: "cheaper vs its PCA factors (−s)", directional: true, page: "/pca" },
  { k: "seasonal", label: "Seasonal", short: "Seasonal", head: "Seasonal", orient: "better seasonal month ahead (vs peers, calendar only)", directional: true, page: "/seasonality" },
  { k: "analogs", label: "Analogs", short: "Analogs", head: "Analogs", orient: "better returns after its own past analogs (vs normal)", directional: true, page: "/analogs" },
  { k: "signal", label: "Live signal", short: "Signal", head: "Live signal", orient: "a live LONG signal with a strong walk-forward record (short signals rank low)", directional: true, page: "/universal-screener" },
  { k: "regime", label: "Macro regime", short: "Regime", head: "Macro regime", orient: "did better (vs subindustry) in today's macro regime before — Regimes › Rank for today", directional: true, page: "/performance" },
  { k: "level", label: "Level proximity", short: "Level", head: "Near support", orient: "closer to nearest support (in ATR) — not a bullish/bearish call", directional: false, page: "/levels" },
  { k: "harsi", label: "Your HARSI pullback", short: "HARSI", head: "HARSI pullback", orient: "more of your HARSI long setup on its own chart (weekly HARSI back near 0 after a high and turning green, the trend holding, the daily at or below 0); the short setup's parts rank low", directional: true, page: "/book" },
];

/** Shown beside the others, never counted in Agreement or the models' consensus: your HARSI pullback, added
 *  2026-12-22 (docs/long-short-candidates-plan.md §14.5), kept out so their numbers and their history don't move. */
export const NOT_COUNTED: ReadonlySet<RMColKey> = new Set<RMColKey>(["harsi"]);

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
export function buildMatrix(names: string[], cols: RMColumn[], include: RMColKey[] = RM_COLUMNS.map((c) => c.k).filter((k) => !NOT_COUNTED.has(k)), minHave = 2): RMRow[] {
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

// ── Snapshots (P3): one per day per scope, so a later run can show what moved ──
/** Ranks saved with a run: per name [Agreement, then one percentile per column in `cols`], rounded; −1 = none. */
export interface RMSnap { id: string; date: string; scope: string; mode: "page" | "defaults"; cols: RMColKey[]; rows: Record<string, number[]> }
export const RM_SNAP_KEEP = 30;

/** Stable short hash of a scope's names (order-free). */
export function scopeHash(names: string[]): string {
  let h = 5381; for (const c of [...names].map((n) => n.toUpperCase()).sort().join(",")) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
  return `${names.length}-${h.toString(36)}`;
}

export function snapshotOf(rows: RMRow[], cols: RMColKey[], scope: string, mode: RMSnap["mode"], date: string): RMSnap {
  const out: Record<string, number[]> = {};
  for (const r of rows) {
    if (!Object.keys(r.cells).length) continue;
    out[r.name] = [r.agreement == null ? -1 : Math.round(r.agreement), ...cols.map((k) => (r.cells[k] ? Math.round(r.cells[k]!.pct) : -1))];
  }
  return { id: `rm-${date}-${scope}-${mode}`, date, scope, mode, cols, rows: out };
}

export interface RMDelta { isNew: boolean; dAgree: number | null; dPct: Partial<Record<RMColKey, number>>; was: Partial<Record<RMColKey | "agreement", number>> }
/** Today's rows vs a snapshot: change in Agreement and in each column's percentile (+ = moved up). */
export function diffVsSnap(rows: RMRow[], snap: RMSnap): Map<string, RMDelta> {
  const out = new Map<string, RMDelta>();
  for (const r of rows) {
    const prev = snap.rows[r.name];
    if (!prev) { out.set(r.name, { isNew: true, dAgree: null, dPct: {}, was: {} }); continue; }
    const was: RMDelta["was"] = {}; const dPct: RMDelta["dPct"] = {};
    if (prev[0] >= 0) was.agreement = prev[0];
    snap.cols.forEach((k, i) => { const p = prev[i + 1]; if (p >= 0) { was[k] = p; if (r.cells[k]) dPct[k] = Math.round(r.cells[k]!.pct) - p; } });
    out.set(r.name, { isNew: false, dAgree: r.agreement != null && prev[0] >= 0 ? Math.round(r.agreement) - prev[0] : null, dPct, was });
  }
  return out;
}

/** Add a snapshot: same date + scope + mode replaces; keep the latest RM_SNAP_KEEP per scope. */
export function addSnap(list: RMSnap[], snap: RMSnap): RMSnap[] {
  const others = list.filter((s) => !(s.scope === snap.scope && s.date === snap.date && s.mode === snap.mode));
  const mine = [...others.filter((s) => s.scope === snap.scope), snap].sort((a, b) => a.date.localeCompare(b.date)).slice(-RM_SNAP_KEEP);
  return [...others.filter((s) => s.scope !== snap.scope), ...mine];
}
