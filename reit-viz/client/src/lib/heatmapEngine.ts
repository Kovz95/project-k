// Heatmap — column definitions, peer / history z & percentile helpers and the
// row enrichment (incl. the Conviction composite), moved out of
// pages/Heatmap.tsx so the page and its nightly alert
// (server/alerts/adapters.ts) compute identically.
import { isMetricUnavailable } from "@/lib/metricCategories";
import {
  getMultiMetricForAllTickers,
  getOhlcData,
  formatMetricDisplay,
  metricDecimals,
  type ClassifiedBase,
} from "@/lib/dataService";
import { marketOf } from "@/lib/tickerMarket";
import { apiRequest } from "@/lib/queryClient";
import type { FilterColumn } from "@/lib/columnFilters";
import { fixedNoNegZero } from "@/lib/dataService";

// ── Column definitions ──

export interface ColDef {
  key: string;
  label: string;
  short: string;
  metric: string;
  /** If true, lower values = cheaper = green. Default true for valuation. */
  lowerIsGreen?: boolean;
}

export const ALL_COLUMNS: ColDef[] = [
  { key: "pffo_fy2", label: "P/FFO FY2", short: "P/FFO", metric: "P/FFO FY2", lowerIsGreen: true },
  { key: "paffo_fy2", label: "P/AFFO FY2", short: "P/AFFO", metric: "P/AFFO FY2", lowerIsGreen: true },
  { key: "pe_fy2", label: "P/E FY2", short: "P/E", metric: "P/E FY2", lowerIsGreen: true },
  { key: "eveb_fy2", label: "EV/EBITDA FY2", short: "EV/EB", metric: "EV/EBITDA FY2", lowerIsGreen: true },
  { key: "ffo_yield", label: "FFO Yield FY2", short: "FFO Yld", metric: "FFO Yield FY2", lowerIsGreen: false },
  { key: "div_yield", label: "Dividend Yield", short: "Div Yld", metric: "Dividend Yield", lowerIsGreen: false },
  { key: "ffo_gr_fy1", label: "FY1 FFO Growth", short: "FFO Gr1", metric: "FY1 FFO Growth", lowerIsGreen: false },
  { key: "ffo_gr_fy2", label: "FY2 FFO Growth", short: "FFO Gr2", metric: "FY2 FFO Growth", lowerIsGreen: false },
  { key: "off_52h", label: "% off 52wk High", short: "vs 52H", metric: "% off 52wk High", lowerIsGreen: false },
  { key: "chg_1m", label: "1M Price Chg%", short: "1M Chg", metric: "1M Price Chg%", lowerIsGreen: false },
  { key: "short_int", label: "Short Interest%", short: "SI%", metric: "Short Interest%", lowerIsGreen: true },
  { key: "si_d1w", label: "SI Δ Last Report", short: "SIΔRpt", metric: "SI Δ Last Report", lowerIsGreen: true },
  { key: "si_d1m", label: "SI Δ 1M", short: "SIΔ1M", metric: "SI Δ 1M", lowerIsGreen: true },
  { key: "si_d3m", label: "SI Δ 3M", short: "SIΔ3M", metric: "SI Δ 3M", lowerIsGreen: true },
  { key: "buy_pct", label: "Buy%", short: "Buy%", metric: "Bull%", lowerIsGreen: false },
  // LTM variants
  { key: "pffo_ltm", label: "P/FFO LTM", short: "P/FFO L", metric: "P/FFO LTM", lowerIsGreen: true },
  { key: "paffo_ltm", label: "P/AFFO LTM", short: "P/AFFO L", metric: "P/AFFO LTM", lowerIsGreen: true },
  { key: "pe_ltm", label: "P/E LTM", short: "P/E L", metric: "P/E LTM", lowerIsGreen: true },
  { key: "eveb_ltm", label: "EV/EBITDA LTM", short: "EV/EB L", metric: "EV/EBITDA LTM", lowerIsGreen: true },
  // Additional Yields
  { key: "affo_yield_fy2", label: "AFFO Yield FY2", short: "AFFO Yld", metric: "AFFO Yield FY2", lowerIsGreen: false },
  { key: "ffo_yield_ltm", label: "FFO Yield LTM", short: "FFO Y L", metric: "FFO Yield LTM", lowerIsGreen: false },
  { key: "affo_yield_ltm", label: "AFFO Yield LTM", short: "AFFO Y L", metric: "AFFO Yield LTM", lowerIsGreen: false },
  // Growth
  { key: "affo_gr_fy1", label: "FY1 AFFO Growth", short: "AFFO Gr1", metric: "FY1 AFFO Growth", lowerIsGreen: false },
  { key: "affo_gr_fy2", label: "FY2 AFFO Growth", short: "AFFO Gr2", metric: "FY2 AFFO Growth", lowerIsGreen: false },
  { key: "eps_gr_fy1", label: "FY1 EPS Growth", short: "EPS Gr1", metric: "FY1 EPS Growth", lowerIsGreen: false },
  { key: "eps_gr_fy2", label: "FY2 EPS Growth", short: "EPS Gr2", metric: "FY2 EPS Growth", lowerIsGreen: false },
  // Implied Cap Rate
  { key: "imp_cap_rate", label: "Implied Cap Rate", short: "Cap Rate", metric: "Implied Cap Rate", lowerIsGreen: false },
];

export const ALL_METRICS = ALL_COLUMNS.map(c => c.metric);

// Columns that fold into the "Conviction" composite — the valuation lenses where
// cheap = attractive. Each name's conviction = mean attractiveness z across these
// (orientation-adjusted so + = cheap/long), so a high score = cheap on EVERYTHING.
export const CONVICTION_KEYS = ["pffo_fy2", "paffo_fy2", "pe_fy2", "eveb_fy2", "ffo_yield", "div_yield", "imp_cap_rate"];

// Metrics that are computed from deltas on the client side (SI Δ) — no trailing history available
export const COMPUTED_METRICS = new Set(["SI Δ Last Report", "SI Δ 1W", "SI Δ 1M", "SI Δ 3M", "SI Δ 6M"]);

// Metrics we can fetch trailing history for (exclude computed delta metrics)
export const TRAILING_METRICS = [...new Set(
  ALL_COLUMNS.filter(c => !COMPUTED_METRICS.has(c.metric)).map(c => c.metric)
)];

// ── View mode: current metrics table vs pairwise ratio-dislocation matrix ──
export type ViewMode = "metrics" | "matrix";

// Max tickers rendered in the N×N pair matrix (keeps compute + DOM bounded)
export const MATRIX_CAP = 40;

// ── Two orthogonal controls ──
// Reference: what are we comparing against?
export type Reference = "peers" | "history";
// Display: what numbers to show + what drives color?
export type DisplayMode = "raw" | "zscore" | "percentile" | "none";

// ── Helper: compute z-scores within a group ──
export function zScoresForColumn(
  values: (number | null)[],
): (number | null)[] {
  const valid = values.filter((v): v is number => v !== null);
  if (valid.length < 3) return values.map(() => null);
  const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
  const std = Math.sqrt(valid.reduce((a, b) => a + (b - mean) ** 2, 0) / valid.length);
  if (std < 1e-9) return values.map(() => null);
  return values.map(v => (v !== null ? (v - mean) / std : null));
}

// ── Peer percentiles within a group ──
export function peerPercentilesForColumn(
  values: (number | null)[],
): (number | null)[] {
  const validVals = values.filter((v): v is number => v !== null);
  if (validVals.length < 2) return values.map(() => null);
  return values.map(v => {
    if (v === null) return null;
    const below = validVals.filter(x => x < v).length;
    return (below / validVals.length) * 100;
  });
}

// ── Color mapping: z-score → cell background ──
export function zColor(z: number | null, lowerIsGreen: boolean): string {
  if (z === null) return "transparent";
  const adjusted = lowerIsGreen ? -z : z;
  const clamped = Math.max(-3, Math.min(3, adjusted));
  if (clamped >= 0) {
    const t = clamped / 3;
    const alpha = 0.12 + t * 0.38;
    return `rgba(34, 197, 94, ${alpha.toFixed(3)})`;
  } else {
    const t = -clamped / 3;
    const alpha = 0.12 + t * 0.38;
    return `rgba(239, 68, 68, ${alpha.toFixed(3)})`;
  }
}

// ── Color mapping: percentile → cell background ──
export function pctColor(pct: number | null, lowerIsGreen: boolean): string {
  if (pct === null) return "transparent";
  // Map 0..100 percentile to a -3..+3 z-like scale for the same color range
  const normalized = ((pct - 50) / 50) * 3; // 0%→-3, 50%→0, 100%→+3
  return zColor(normalized, lowerIsGreen);
}

// ── Historical percentile for a value against trailing values ──
export function historicalPercentile(current: number, trailing: number[]): number | null {
  if (trailing.length < 5) return null;
  const below = trailing.filter(v => v < current).length;
  return (below / trailing.length) * 100;
}

// ── Mean-reversion half-life of a (positive) ratio series ──
// AR(1) on log(ratio): logr_t = a + φ·logr_{t-1}. Half-life = -ln2/ln(φ) when
// 0 < φ < 1 (mean-reverting). Returns null when φ ≥ 1 (trending / random-walk /
// structurally broken — the pairs you do NOT want to fade). Units = bars (days).
export function meanReversionHalfLife(series: number[]): number | null {
  if (series.length < 30) return null;
  const l: number[] = [];
  for (const v of series) { if (v > 0 && Number.isFinite(v)) l.push(Math.log(v)); }
  if (l.length < 30) return null;
  const x = l.slice(0, -1), y = l.slice(1), m = x.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < m; i++) { sx += x[i]; sy += y[i]; sxx += x[i] * x[i]; sxy += x[i] * y[i]; }
  const denom = m * sxx - sx * sx;
  if (Math.abs(denom) < 1e-12) return null;
  const phi = (m * sxy - sx * sy) / denom;
  if (!(phi > 0 && phi < 1)) return null;
  return -Math.LN2 / Math.log(phi);
}

// ── Historical z-score ──
export function historicalZScore(current: number, trailing: number[]): number | null {
  if (trailing.length < 20) return null;
  const mean = trailing.reduce((a, b) => a + b, 0) / trailing.length;
  const std = Math.sqrt(trailing.reduce((a, b) => a + (b - mean) ** 2, 0) / trailing.length);
  if (std < 1e-9) return null;
  return (current - mean) / std;
}

// ── Format value ── (row values come from getMultiMetricForAllTickers,
// already in display units → shared display-unit formatter)
export function fmtVal(v: number | null | undefined, col: ColDef): string {
  return formatMetricDisplay(v, col.metric) || "—";
}

// ── Subindustry short names ──
export function shortSubindustry(s: string): string {
  return s
    .replace(" Equity REITs", "")
    .replace("Healthcare and Life Sciences", "Healthcare")
    .replace("Industrial and Warehouse", "Industrial")
    .replace("Hotel and Motel", "Hotels");
}

// ── Row type ──
export interface HeatmapRow extends ClassifiedBase {
  values: Record<string, number | null>;
  zScores: Record<string, number | null>;
  percentiles: Record<string, number | null>;
  /** composite cheap-on-everything score (mean attractiveness z over CONVICTION_KEYS) */
  conviction: number | null;
  /** strongest single-metric dislocation (max |z| across columns) — for the filter */
  maxAbsZ: number;
  /** as-of displayed value per column (= current when asOfOffset is 0) */
  effValues: Record<string, number | null>;
}

// ── Classification grouping levels ──
export const GROUP_LEVELS = [
  { value: "none", label: "No grouping" },
  { value: "economy", label: "Economy" },
  { value: "sector", label: "Sector" },
  { value: "subsector", label: "Subsector" },
  { value: "industryGroup", label: "Industry Group" },
  { value: "industry", label: "Industry" },
  { value: "subindustry", label: "Subindustry" },
] as const;

export type GroupLevel = typeof GROUP_LEVELS[number]["value"];

export function groupByLevel(rows: HeatmapRow[], level: GroupLevel): Map<string, HeatmapRow[]> | null {
  if (level === "none") return null;
  const map = new Map<string, HeatmapRow[]>();
  for (const row of rows) {
    const key = (row as any)[level] || "Other";
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(row);
  }
  return map;
}

export type HeatmapTrailing = Record<string, Record<string, { current: number | null; values: number[] }>>;

/** Latest snapshot of every heatmap metric for all tickers. */
export const fetchHeatmapSnapshot = () => getMultiMetricForAllTickers(ALL_METRICS);

/** Trailing values for every trailing-capable metric (one batch request). */
export async function fetchHeatmapTrailing(trailingDays: number, metrics: string[] = TRAILING_METRICS): Promise<HeatmapTrailing> {
  const resp = await apiRequest("POST", "/api/batch-trailing-multi", {
    metrics,
    trailingDays,
  });
  if (!resp.ok) throw new Error("Failed to fetch trailing data");
  const json = await resp.json();
  return json.data as HeatmapTrailing;
}

/** metric → ticker → trailing values[] */
export function buildTrailingMap(trailingMulti: HeatmapTrailing | null | undefined): Map<string, Map<string, number[]>> {
  if (!trailingMulti) return new Map<string, Map<string, number[]>>();
  const outer = new Map<string, Map<string, number[]>>();
  for (const [metric, tickerData] of Object.entries(trailingMulti)) {
    const inner = new Map<string, number[]>();
    for (const [ticker, d] of Object.entries(tickerData)) {
      inner.set(ticker, d.values);
    }
    outer.set(metric, inner);
  }
  return outer;
}

export function buildHeatmapRows(snapshot: any[]): HeatmapRow[] {
  return snapshot.map(t => ({
    ticker: t.ticker,
    name: t.name,
    economy: t.economy || "",
    sector: t.sector || "",
    subsector: t.subsector || "",
    industryGroup: t.industryGroup || "",
    industry: t.industry || "",
    subindustry: t.subindustry || "Other",
    values: t.values,
    zScores: {},
    percentiles: {},
    conviction: null,
    maxAbsZ: 0,
    effValues: {},
  }));
}

/** Per-column z / percentile (vs peers or own history, as of `asOfOffset`
 *  bars back) + the Conviction composite and strongest dislocation per row.
 *  Mutates and returns a copy of the row list, as the page memo did. */
export function enrichHeatmapRows(
  rows: HeatmapRow[],
  opts: { columns: ColDef[]; reference: string; trailingMap: Map<string, Map<string, number[]>>; groupBy: string; peerScope: string; asOfOffset: number },
): HeatmapRow[] {
  if (rows.length === 0) return rows;
  const { columns: COLUMNS, reference, trailingMap, groupBy, peerScope, asOfOffset } = opts;

  const peerLevel = groupBy !== "none" ? groupBy : "subindustry";
  const groups = groupByLevel(rows, peerLevel as GroupLevel);

  for (const col of COLUMNS) {
    const series = trailingMap.get(col.metric); // ticker → trailing values[]
    // As-of value + trailing window per ticker. offset 0 = current snapshot;
    // offset N = value N bars back (and history truncated to that point).
    const effVal = new Map<string, number | null>();
    const effTrail = new Map<string, number[]>();
    for (const r of rows) {
      const s = series?.get(r.ticker) ?? [];
      if (asOfOffset > 0) {
        if (s.length > asOfOffset) {
          const idx = s.length - 1 - asOfOffset;
          effVal.set(r.ticker, s[idx] ?? null);
          effTrail.set(r.ticker, s.slice(0, idx + 1));
        } else {
          effVal.set(r.ticker, null);
          effTrail.set(r.ticker, []);
        }
      } else {
        effVal.set(r.ticker, r.values[col.metric] ?? null);
        effTrail.set(r.ticker, s);
      }
      r.effValues[col.key] = effVal.get(r.ticker) ?? null;
    }

    if (reference === "history") {
      // vs History: each ticker compared to its own trailing data (up to as-of).
      for (const r of rows) {
        const v = effVal.get(r.ticker)!;
        const trailing = effTrail.get(r.ticker)!;
        if (v !== null && trailing.length >= 5) {
          r.zScores[col.key] = historicalZScore(v, trailing);
          r.percentiles[col.key] = historicalPercentile(v, trailing);
        } else {
          r.zScores[col.key] = null;
          r.percentiles[col.key] = null;
        }
      }
    } else {
      // vs Peers: within the classification group (or universe).
      const computeForGroup = (groupRows: HeatmapRow[]) => {
        const vals = groupRows.map(r => effVal.get(r.ticker) ?? null);
        const zs = zScoresForColumn(vals);
        const pcts = peerPercentilesForColumn(vals);
        groupRows.forEach((r, i) => {
          r.zScores[col.key] = zs[i];
          r.percentiles[col.key] = pcts[i];
        });
      };

      if (groups && peerScope === "group") {
        for (const [, groupRows] of groups) {
          computeForGroup(groupRows);
        }
      } else {
        // No grouping, or "vs Universe" scope — compare across the full universe.
        computeForGroup(rows);
      }
    }
  }

  // Composite conviction + strongest dislocation per row (from the z's just set).
  for (const r of rows) {
    let sum = 0, cnt = 0, maxAbs = 0;
    for (const col of COLUMNS) {
      const z = r.zScores[col.key];
      if (z === null || z === undefined) continue;
      if (Math.abs(z) > maxAbs) maxAbs = Math.abs(z);
      if (CONVICTION_KEYS.includes(col.key)) {
        sum += (col.lowerIsGreen !== false ? -z : z); // + = cheap/attractive
        cnt++;
      }
    }
    r.conviction = cnt >= 2 ? sum / cnt : null;
    r.maxAbsZ = maxAbs;
  }

  return [...rows];
}
