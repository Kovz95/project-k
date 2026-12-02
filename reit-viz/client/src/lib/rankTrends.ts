// Weekly Ranks: rank history over time + group standings
// (docs/weekly-ranks-rebuild-plan.md §2–§3).
//
// PURE and dependency-free (no `@/` imports) so scripts/test-rank-trends.ts runs it
// under tsx. An order is a ranking: index 0 = rank 1.

export interface RankPoint {
  /** Local YYYY-MM-DD. */
  date: string;
  order: string[];
}
export type PointKind = "auto" | "snapshot" | "live";
export interface ChartPoint extends RankPoint {
  kind: PointKind;
  /** Snapshot name (snapshot points). */
  label?: string;
  /** Snapshot id (snapshot points). */
  id?: string;
}

const DAY = 86400000;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayNum = (iso: string): number => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);
const isoOf = (d: number): string => new Date(d * DAY).toISOString().slice(0, 10);
const sameOrder = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((t, i) => t === b[i]);

/** Monday of the date's week (YYYY-MM-DD). */
export function weekKey(iso: string): string {
  const d = dayNum(iso);
  const dow = (new Date(d * DAY).getUTCDay() + 6) % 7; // Mon = 0
  return isoOf(d - dow);
}

/** Valid points only, sorted by date, one per date (the last one wins). */
export function normalizeHistory(v: unknown): RankPoint[] {
  if (!Array.isArray(v)) return [];
  const byDate = new Map<string, string[]>();
  for (const p of v) {
    if (!p || typeof p !== "object") continue;
    const date = (p as any).date, order = (p as any).order;
    if (typeof date !== "string" || !ISO_RE.test(date) || !Array.isArray(order)) continue;
    byDate.set(date, order.filter((t: unknown): t is string => typeof t === "string"));
  }
  return [...byDate.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, order]) => ({ date, order }));
}

/**
 * Record the order as it stands on `date`: one point per day the order changed, the
 * day's last order winning. Returns the SAME array when nothing changes, so callers
 * can skip a write. Going back to the previous day's order drops today's point.
 */
export function recordPoint(history: RankPoint[], date: string, order: readonly string[]): RankPoint[] {
  if (!order.length || !ISO_RE.test(date)) return history;
  const today = history.find((p) => p.date === date);
  const before = history.filter((p) => p.date < date);
  const prev = before[before.length - 1];
  if (prev && sameOrder(prev.order, order)) return today ? history.filter((p) => p.date !== date) : history;
  if (today && sameOrder(today.order, order)) return history;
  const after = history.filter((p) => p.date > date);
  return [...before, { date, order: order.slice() }, ...after];
}

/**
 * Keep every point from the last `keepDays` days; older ones thin to the last point
 * of each week. Returns the SAME array when nothing is dropped.
 */
export function thinHistory(history: RankPoint[], today: string, keepDays = 182): RankPoint[] {
  if (!ISO_RE.test(today)) return history;
  const cutoff = dayNum(today) - keepDays;
  const lastOfWeek = new Map<string, string>();
  for (const p of history) if (dayNum(p.date) < cutoff) lastOfWeek.set(weekKey(p.date), p.date);
  const out = history.filter((p) => dayNum(p.date) >= cutoff || lastOfWeek.get(weekKey(p.date)) === p.date);
  return out.length === history.length ? history : out;
}

/**
 * Every point a chart draws: automatic points, saved snapshots (a snapshot wins over
 * an automatic point on the same date) and today's live order (wins over both).
 */
export function mergeChartPoints(
  history: readonly RankPoint[],
  snapshots: ReadonlyArray<{ id: string; name: string; date: string; order: string[] }>,
  live: readonly string[] | null,
  today: string,
): ChartPoint[] {
  const byDate = new Map<string, ChartPoint>();
  for (const p of history) byDate.set(p.date, { date: p.date, order: p.order, kind: "auto" });
  for (const s of snapshots) {
    if (!ISO_RE.test(s.date) || !Array.isArray(s.order)) continue;
    byDate.set(s.date, { date: s.date, order: s.order, kind: "snapshot", label: s.name, id: s.id });
  }
  if (live && live.length && ISO_RE.test(today)) byDate.set(today, { date: today, order: live.slice(), kind: "live" });
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** The latest point dated on or before `date`, or null. */
export function pointOnOrBefore<T extends RankPoint>(points: readonly T[], date: string): T | null {
  let best: T | null = null;
  for (const p of points) if (p.date <= date && (!best || p.date >= best.date)) best = p;
  return best;
}

/** `iso` minus `days` calendar days. */
export function daysBefore(iso: string, days: number): string {
  return isoOf(dayNum(iso) - days);
}

export function rankMap(order: readonly string[]): Map<string, number> {
  const m = new Map<string, number>();
  order.forEach((t, i) => m.set(t, i + 1));
  return m;
}

/** 100 = top of the ranking, 0 = bottom (50 = middle). A one-name ranking is 100. */
export function percentileOf(rank: number, n: number): number {
  return n <= 1 ? 100 : (100 * (n - rank)) / (n - 1);
}

export type SeriesMode = "rank" | "pct";

/** Each ticker's rank (or percentile) at every point; null where it wasn't ranked. */
export function rankSeries(points: readonly RankPoint[], tickers: readonly string[], mode: SeriesMode): Record<string, Array<number | null>> {
  const maps = points.map((p) => rankMap(p.order));
  const out: Record<string, Array<number | null>> = {};
  for (const t of tickers) {
    out[t] = maps.map((m, i) => {
      const r = m.get(t);
      if (r == null) return null;
      return mode === "rank" ? r : percentileOf(r, points[i].order.length);
    });
  }
  return out;
}

export interface NameTrend {
  best: number | null;
  worst: number | null;
  avg: number | null;
  /** Distinct weeks with at least one point where the name ranked in the top `topN`. */
  weeksInTop: number;
}

export function nameTrend(points: readonly RankPoint[], ticker: string, topN = 10): NameTrend {
  const ranks: number[] = [];
  const weeks = new Set<string>();
  for (const p of points) {
    const i = p.order.indexOf(ticker);
    if (i < 0) continue;
    ranks.push(i + 1);
    if (i + 1 <= topN) weeks.add(weekKey(p.date));
  }
  if (!ranks.length) return { best: null, worst: null, avg: null, weeksInTop: 0 };
  return {
    best: Math.min(...ranks),
    worst: Math.max(...ranks),
    avg: ranks.reduce((s, r) => s + r, 0) / ranks.length,
    weeksInTop: weeks.size,
  };
}

// ── Group standings ─────────────────────────────────────────────────────────

/**
 * How far a group's average rank sits from where random placement would put it.
 * k names drawn at random from ranks 1..n have a mean rank centred on (n+1)/2 with
 * standard deviation √((n+1)(n−k)/(12k)) (sampling without replacement).
 * Positive = ranked above the middle. null for a one-name group or the whole list.
 */
export function tiltZ(avgRank: number, k: number, n: number): number | null {
  if (k < 2 || k >= n) return null;
  const sd = Math.sqrt(((n + 1) * (n - k)) / (12 * k));
  return sd > 0 ? ((n + 1) / 2 - avgRank) / sd : null;
}

export interface GroupStat {
  label: string;
  names: string[];
  count: number;
  avgRank: number;
  medianRank: number;
  /** Mean percentile of the group's names (100 = all at the top). */
  avgPct: number;
  /** Share of the group's names in the top / bottom quarter of the ranking. */
  topQ: number;
  bottomQ: number;
  best: number;
  worst: number;
  tiltZ: number | null;
}

const median = (xs: number[]): number => {
  const s = xs.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** One row per group, best average rank first. `groupOf` must return a label for every name. */
export function groupStats(order: readonly string[], groupOf: (t: string) => string): GroupStat[] {
  const n = order.length;
  if (!n) return [];
  const q = Math.max(1, Math.ceil(n / 4));
  const by = new Map<string, Array<{ t: string; r: number }>>();
  order.forEach((t, i) => {
    const g = groupOf(t);
    (by.get(g) ?? by.set(g, []).get(g)!).push({ t, r: i + 1 });
  });
  const out: GroupStat[] = [];
  for (const [label, rows] of by) {
    const ranks = rows.map((x) => x.r);
    const avgRank = ranks.reduce((s, r) => s + r, 0) / ranks.length;
    out.push({
      label,
      names: rows.map((x) => x.t),
      count: rows.length,
      avgRank,
      medianRank: median(ranks),
      avgPct: ranks.reduce((s, r) => s + percentileOf(r, n), 0) / ranks.length,
      topQ: ranks.filter((r) => r <= q).length / ranks.length,
      bottomQ: ranks.filter((r) => r > n - q).length / ranks.length,
      best: Math.min(...ranks),
      worst: Math.max(...ranks),
      tiltZ: tiltZ(avgRank, rows.length, n),
    });
  }
  return out.sort((a, b) => a.avgRank - b.avgRank || (a.label < b.label ? -1 : 1));
}

export interface H2HCell {
  /** Cross pairs (row-group name, column-group name) where the row name ranks higher. */
  above: number;
  pairs: number;
  /** above / pairs; null when either group is empty. */
  share: number | null;
  /** Your direct calls row-name ▸ column-name, and the reverse. */
  callsFor: number;
  callsAgainst: number;
}

/** Pairwise group standings from the order, plus the direct calls between groups. */
export function headToHead(
  order: readonly string[],
  groupOf: (t: string) => string,
  pins: ReadonlyArray<readonly [string, string]> = [],
): { labels: string[]; cells: Record<string, Record<string, H2HCell>> } {
  const labels = groupStats(order, groupOf).map((g) => g.label);
  const ranksOf = new Map<string, number[]>();
  order.forEach((t, i) => {
    const g = groupOf(t);
    (ranksOf.get(g) ?? ranksOf.set(g, []).get(g)!).push(i + 1);
  });
  const inOrder = new Set(order);
  const cells: Record<string, Record<string, H2HCell>> = {};
  for (const a of labels) {
    cells[a] = {};
    for (const b of labels) {
      if (a === b) continue;
      const ra = ranksOf.get(a) ?? [], rb = ranksOf.get(b) ?? [];
      let above = 0;
      for (const x of ra) for (const y of rb) if (x < y) above++;
      const pairs = ra.length * rb.length;
      cells[a][b] = { above, pairs, share: pairs ? above / pairs : null, callsFor: 0, callsAgainst: 0 };
    }
  }
  for (const [w, l] of pins) {
    if (!inOrder.has(w) || !inOrder.has(l)) continue;
    const gw = groupOf(w), gl = groupOf(l);
    if (gw === gl || !cells[gw]?.[gl]) continue;
    cells[gw][gl].callsFor++;
    cells[gl][gw].callsAgainst++;
  }
  return { labels, cells };
}

/** Each group's average percentile at every point (within that point's ranking). */
export function groupSeries(points: readonly RankPoint[], groupOf: (t: string) => string, labels: readonly string[]): Record<string, Array<number | null>> {
  const out: Record<string, Array<number | null>> = Object.fromEntries(labels.map((l) => [l, [] as Array<number | null>]));
  for (const p of points) {
    const n = p.order.length;
    const sum = new Map<string, number>(), cnt = new Map<string, number>();
    p.order.forEach((t, i) => {
      const g = groupOf(t);
      sum.set(g, (sum.get(g) ?? 0) + percentileOf(i + 1, n));
      cnt.set(g, (cnt.get(g) ?? 0) + 1);
    });
    for (const l of labels) out[l].push(cnt.get(l) ? sum.get(l)! / cnt.get(l)! : null);
  }
  return out;
}
