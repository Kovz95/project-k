// Rank Matrix › Pairs (docs/rank-matrix-plan.md §6a). Pure.
// A pair is unordered; each ranking makes a DIRECTIONAL call (long one leg, short the
// other) with a strength. Per column the strength |v| becomes a percentile p within
// the column, and the cell's position = 50 ± p/2 toward the leg it favours — so 100 =
// that ranking's strongest "long A", 0 = its strongest "long B", 50 = no call. The
// value is invariant to which leg is listed first (A = the alphabetically first leg).
import { percentiles } from "@/lib/rankMatrix";

export type PMColKey = "book" | "disloc" | "seasonal" | "earnings";
/** `head` = plain-English column header (display only, docs/plain-english-headers-plan.md §A4). */
export interface PMColDef { k: PMColKey; label: string; short: string; head: string; reads: string; page: string }
export const PM_COLUMNS: PMColDef[] = [
  { k: "book", label: "Pair Book", short: "Book", head: "Pair Book", reads: "your latest saved Pair Book (Pair Rank run): top-50 pairs by Direct, long > short", page: "/pair-rank" },
  { k: "disloc", label: "Disloc reversion", short: "Disloc", head: "Dislocation fade", reads: "stretched pairs (|z| ≥ 2): fade the stretch, strength = expected past fade return", page: "/correlation" },
  { k: "seasonal", label: "Seasonal pairs", short: "Seasonal", head: "Seasonal pair", reads: "A ÷ B seasonal score for the month ahead (calendar only)", page: "/seasonality" },
  { k: "earnings", label: "Relative earnings", short: "Earnings", head: "Relative earnings", reads: "both legs printed this season: long the better reactor, strength = reaction gap", page: "/earnings-reaction" },
];

export const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
export const legsOf = (key: string): [string, string] => key.split("|") as [string, string];

/** A column's call on one pair: `long` = the leg it favours, `s` = strength (≥ 0). */
export interface PMCall { long: string; s: number; text: string }
export interface PMColumn { k: PMColKey; calls: Map<string, PMCall>; t: number | null; tNote: string; note?: string; /** ym → pair → call then (point-in-time; Validate). */ hist?: Map<string, Map<string, PMCall>> }

export interface PMRowCell { pos: number; long: string; strengthPct: number; text: string }
export interface PMRow {
  key: string; a: string; b: string;
  cells: Partial<Record<PMColKey, PMRowCell>>;
  have: number;
  /** Mean position (50 = no consensus; > 50 favours A). */
  agreement: number | null;
  /** The leg the average favours, and how strongly (0–100 = |agreement − 50| × 2). */
  consensus: { long: string; strength: number } | null;
  /** Max − min position: high = the rankings point at different legs. */
  split: number | null;
  /** At least one column favours each leg (a direct disagreement). */
  conflict: boolean;
}

export function buildPairMatrix(cols: PMColumn[], minHave = 1): PMRow[] {
  const keys = new Set<string>(); for (const c of cols) for (const k of c.calls.keys()) keys.add(k);
  const pct = new Map<PMColKey, Map<string, { rank: number; pct: number }>>();
  for (const c of cols) pct.set(c.k, percentiles([...c.calls].map(([name, x]) => ({ name, v: x.s }))));
  return [...keys].map((key) => {
    const [a, b] = legsOf(key);
    const cells: PMRow["cells"] = {};
    for (const c of cols) {
      const x = c.calls.get(key), p = pct.get(c.k)!.get(key);
      if (!x || !p) continue;
      // Share of the column's calls at or below this strength, so the weakest call still
      // leans 1/n toward its leg (a strength-0 call is no call).
      const n = c.calls.size, share = n > 0 ? ((p.pct / 100) * (n - 1) + 1) / n * 100 : 0;
      const half = x.s > 0 ? share / 2 : 0;
      cells[c.k] = { pos: x.long === a ? 50 + half : 50 - half, long: x.long, strengthPct: share, text: x.text };
    }
    const vals = Object.values(cells) as PMRowCell[];
    const agreement = vals.length >= minHave && vals.length ? vals.reduce((s, c) => s + c.pos, 0) / vals.length : null;
    return {
      key, a, b, cells, have: vals.length, agreement,
      consensus: agreement == null ? null : { long: agreement >= 50 ? a : b, strength: Math.abs(agreement - 50) * 2 },
      split: vals.length >= 2 ? Math.max(...vals.map((c) => c.pos)) - Math.min(...vals.map((c) => c.pos)) : null,
      conflict: vals.some((c) => c.pos > 50) && vals.some((c) => c.pos < 50),
    };
  });
}
